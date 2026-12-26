/**
 * [INPUT]:  A command the user has sent in a task.
 * [OUTPUT]: Those that begin something beside the conversation: `/cmd`, `/jump-session`, `/workflows`, `/review`, `/learn`.
 *           The agent never sees them.
 * [POS]:    `src/state/app/`, called by `soloTurnActions.ts` through `taskCommandRegistry.ts`. Upstream: `main/commands/builtins.ts`,
 *           `renderer/lib/navigationCommands.ts`.
 */
import { parseSessionDeepLinkHref } from "../models/inlineChipsModel";
import { showToast } from "../../utils/toast";
import { tr } from "../../i18n";
import { awbServerWorkdir } from "../../protocol/awbProfile";
import { execWorkspaceShell } from "../../transport/nodeM3/gitSavepointApi";
import type { SoloSessionItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { openTask } from "../sidebarTaskStore";
import { registerTaskCommand } from "../taskCommandRegistry";
import { connectionMode, credentials, ensureRightSidebarVisible, messagesBySession, refreshCurrentCredentials, sessions, sessionWorkdir, workspaces } from "./coreSignals";
import { startLearning } from "./learning";
import { startReview } from "./reviews";
import { appendMessage } from "./soloTurnActions";
import { selectSoloSession } from "./workspaceActions";

let shown = 0;

/** Runs once on the server, in the folder of the task; an SSH project has only a scratch folder there. */
async function runShell(session: SoloSessionItem, cmdLine: string): Promise<void> {
  const workspace = workspaces().find((entry) => entry.id === session.workspaceId);
  const cwd = workspace ? sessionWorkdir(session, workspace) : "";
  const creds = credentials();
  const startedAt = Date.now();
  const nothing = { exitCode: -1, stdout: "", stderr: "", timedOut: false };
  const result = !cmdLine
    ? { ...nothing, stderr: "usage: /cmd <shell command>", spawnError: "empty command" }
    : connectionMode() !== "real" || !creds
      ? { ...nothing, spawnError: "not signed in" }
      : await execWorkspaceShell(creds, awbServerWorkdir(cwd), cmdLine, refreshCurrentCredentials).then(
          ({ error, ...ran }) => ({ ...ran, ...(error ? { spawnError: error } : {}) }),
          (err: unknown) => ({ ...nothing, spawnError: messageOf(err) }),
        );
  if (!sessions().some((entry) => entry.id === session.id)) return;
  const data = { cmdLine, cwd, ...result, elapsedMs: cmdLine ? Date.now() - startedAt : 0 };
  appendMessage(session.id, { id: `msg-sys-cmd-${Date.now()}-${(shown += 1)}`, sessionId: session.id, role: "assistant", content: "", systemCard: { cardType: "cmd", data }, createdAt: Date.now() });
}

/** Takes what the user can get hold of: a link to a task, also as `@` puts it into the text, or its bare id. */
function jumpTo(target: string): void {
  if (!target) return void showToast({ title: tr("ccAgent.jumpSession.emptyId"), tone: "error" });
  const from = target.startsWith("[") && target.endsWith(")") ? target.lastIndexOf("](") : -1;
  const href = from >= 0 ? target.slice(from + 2, -1).trim() : target;
  const id = parseSessionDeepLinkHref(href)?.sessionId ?? href;
  if (sessions().some((session) => session.id === id)) selectSoloSession(id);
  else showToast({ title: tr("ccAgent.jumpSession.notFound"), tone: "error" });
}

function showWorkflows(session: SoloSessionItem): void {
  const latest = (messagesBySession()[session.id] ?? []).flatMap((message) => message.agentTasks ?? []).findLast((task) => task.taskType === "local_workflow");
  openTask("tasks", latest?.taskId ?? null);
  ensureRightSidebarVisible("tasks");
}

registerTaskCommand("cmd", (args, session) => void runShell(session, args));
registerTaskCommand("jump-session", jumpTo);
registerTaskCommand("workflows", (_args, session) => showWorkflows(session));
registerTaskCommand("review", (args, session, attachments) => void startReview(session, args, attachments));
registerTaskCommand("learn", (args, session) => void startLearning(session, args));
