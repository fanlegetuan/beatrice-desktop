/**
 * [INPUT]:  A task, its messages so far and the text of the next one.
 * [OUTPUT]: `withContext`: that text as the agent gets it, with what it cannot know by itself: what was said to another engine or in
 *           a task it names, that a plan is still open or a goal over, and the language of the app. `engineBoundary`: the line in the conversation where
 *           the engine or the model changes. None of it is shown as part of the message.
 * [POS]:    `src/state/app/`, for `soloTurnActions.ts`. Upstream: `maker-ipc/{agentHandoff,planReconcile,uiLanguageErrorNote,turnModelChange}.ts`,
 *           `goal-host/inactiveNote.ts`.
 */
import { buildHandoffText, type HandoffSourceMessage } from "../../agent/upstream/agentHandoff";
import { buildGoalInactiveNote, buildPlanReconcileNote, buildUiLanguageErrorNote, hasTrailingGoalVerdictBlock } from "../../agent/upstream/turnNotes";
import type { SystemCardPayload } from "../../components/chat/chatCardsModel";
import { currentLocale } from "../../i18n";
import type { AgentEngine, SoloMessage, SoloSessionItem } from "../../transport/types";
import { todosBySession } from "../soloInteractionStore";
import { referencedTasks } from "./taskReferences";

const nameOf = (engine: AgentEngine): string => (engine === "codex" ? "Codex" : "Claude Code");
const kindOf = (engine: AgentEngine): string => (engine === "codex" ? "codex" : "cc");

/** The parts of a reply in the order they came, each as upstream keeps it in a row of its own. */
function rowsOf(message: SoloMessage): HandoffSourceMessage[] {
  const row = (role: string, content: unknown): HandoffSourceMessage => ({ role, content, createdAt: message.createdAt });
  if (message.systemCard) return [];
  if (message.role === "user") {
    const files = (message.attachedFiles ?? []).map((file) => ({ name: file.name, path: file.remotePath }));
    return [row("user", files.length > 0 ? { text: message.userPromptText ?? message.content, images: [], files } : message.content)];
  }
  const tools = (message.toolCalls ?? []).map((call) => row("tool_use", { toolName: call.name, input: call.input ?? call.summary }));
  const error = message.errorRecord ? [row("error", message.errorRecord.rawMessage)] : [];
  return [...tools, ...(message.content.trim() ? [row("assistant", message.content)] : []), ...error];
}

export function handoffText(session: SoloSessionItem, messages: readonly SoloMessage[], reason: "agent-switch" | "message-deletion"): string {
  return buildHandoffText(messages.flatMap(rowsOf), {
    fromLabel: nameOf(session.ranWith?.engine ?? session.engine),
    toLabel: nameOf(session.engine),
    sessionId: session.id,
    reason,
  });
}

/** What has to be told before the next message, if anything; nothing said yet needs no telling. */
export function handoffDue(session: SoloSessionItem, messages: readonly SoloMessage[]): string | null {
  if (!messages.some((message) => !message.systemCard && message.content.trim())) return null;
  if (session.ranWith && session.ranWith.engine !== session.engine) return handoffText(session, messages, "agent-switch");
  return session.rebuild ? handoffText(session, messages, "message-deletion") : null;
}

export function engineBoundary(session: SoloSessionItem, handoff: string | null): SystemCardPayload | null {
  const before = session.ranWith;
  if (!before) return null;
  if (before.engine !== session.engine) {
    return { cardType: "agent-switch", data: { fromAgentKind: kindOf(before.engine), toAgentKind: kindOf(session.engine), toModel: session.model, ...(handoff ? { handoff } : {}) } };
  }
  return before.model === session.model ? null : { cardType: "agent-switch", data: { modelOnly: true, fromModel: before.model, toModel: session.model } };
}

function notesFor(session: SoloSessionItem, messages: readonly SoloMessage[]): string[] {
  const { goal } = session;
  const goesOn = goal?.status === "active" || (goal?.status === "usageLimited" && goal.usageResetAt != null);
  const lastReply = messages.findLast((message) => message.role === "assistant" && message.content.trim())?.content ?? "";
  const plan = todosBySession()[session.id];
  const openSteps = (plan?.items ?? []).filter((item) => item.status !== "completed").map((item) => item.content);
  return [
    ...(!goesOn && hasTrailingGoalVerdictBlock(lastReply) ? [buildGoalInactiveNote()] : []),
    ...(plan && !plan.sealed && (openSteps.length > 0 || plan.turnFailed) ? [buildPlanReconcileNote({ openSteps, totalSteps: plan.items.length })] : []),
  ];
}

export function withContext(session: SoloSessionItem, messages: readonly SoloMessage[], text: string, handoff: string | null): string {
  const locale = currentLocale();
  // A command of the engine is one only at the very beginning.
  if (text.startsWith("/") && !handoff) return text;
  const quoted = referencedTasks(text);
  return [...(handoff ? [handoff] : []), ...notesFor(session, messages), text, ...(quoted ? [quoted] : []), buildUiLanguageErrorNote(locale === "en-US" ? "en" : locale)].join("\n\n");
}
