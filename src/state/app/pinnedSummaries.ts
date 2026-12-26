/**
 * [INPUT]:  Pinned tasks, while they are shown as cards.
 * [OUTPUT]: `SoloSessionItem.summary`: what the task is and how far it is, in a few words, the fewer the longer nothing happened.
 *           `renewSummary` after a turn, `fillSummaries` when cards are shown.
 * [POS]:    `src/state/app/`, driven by `afterTurn.ts` and `AppRoot.tsx`; shown by `SoloSidebarSessionRow.tsx`.
 *           Upstream: `main/sessionTaskSummary.ts`.
 */
import { STALE_SHORT_MS, SUMMARY_PROMPT, SUMMARY_STALE_MAX_CHARS, maxCharsForTier, pickTier, sanitize } from "../../agent/upstream/taskSummary";
import { runModelOneshot } from "../../transport/nodeM3Client";
import type { SoloMessage, SoloSessionItem } from "../../transport/types";
import { reportSilentError } from "../diagnosticsStore";
import { connectionMode, credentials, getAuthEpoch, isAuthEpochCurrent, isListedSession, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, sidebarPinnedStyle, syncRealPersistence } from "./coreSignals";
import { finalAnswer } from "./replySteps";

const MOST_TOKENS = 120;
const MOST_AT_START = 20;

/** Being written; `true`: something has happened since, once more. */
const writing = new Map<string, boolean>();
/** Tried since the app runs: one that cannot be written is not asked for again and again. */
const tried = new Set<string>();
registerAccountResetHook(() => {
  writing.clear();
  tried.clear();
});

const taskOf = (sessionId: string): SoloSessionItem | undefined => sessions().find((session) => session.id === sessionId);
const shownAsCard = (session: SoloSessionItem | undefined): session is SoloSessionItem => sidebarPinnedStyle() === "card" && Boolean(session?.pinned && !session.archived && isListedSession(session));
const lastUserAt = (messages: readonly SoloMessage[]): number | undefined => messages.findLast((message) => message.role === "user")?.createdAt;

function setSummary(sessionId: string, summary: string | null): void {
  if ((taskOf(sessionId)?.summary ?? null) === summary) return;
  sessions.set(sessions().map((session) => (session.id === sessionId ? { ...session, summary } : session)));
  syncRealPersistence(sessionId);
}

async function write(sessionId: string): Promise<void> {
  const creds = credentials();
  const session = taskOf(sessionId);
  const messages = messagesBySession()[sessionId] ?? [];
  const said = (role: SoloMessage["role"]): string => {
    const last = messages.findLast((message) => message.role === role && !message.systemCard && message.content.trim());
    return last ? (role === "user" ? (last.userPromptText ?? last.content) : finalAnswer(last)).trim() : "";
  };
  const [asked, answered] = [said("user"), said("assistant")];
  if (connectionMode() !== "real" || !creds || !shownAsCard(session) || (!asked && !answered)) return;
  const at = lastUserAt(messages);
  const tier = pickTier({ inactiveMs: Date.now() - (at ?? session.updatedAt), messageCount: messages.length, isScheduled: session.title.startsWith("[Schedule] ") });
  const epoch = getAuthEpoch();
  const { text } = await runModelOneshot(creds, SUMMARY_PROMPT(session.title, asked, answered, tier), session.engine, { maxTokens: MOST_TOKENS }, refreshCurrentCredentials);
  if (!isAuthEpochCurrent(epoch)) return;
  const summary = sanitize(text, maxCharsForTier(tier));
  // Something new was said meanwhile, or the conversation was cleared.
  if (summary && shownAsCard(taskOf(sessionId)) && lastUserAt(messagesBySession()[sessionId] ?? []) === at) setSummary(sessionId, summary);
}

export async function renewSummary(sessionId: string): Promise<void> {
  // An old one would be the first thing seen when cards are shown again.
  if (!shownAsCard(taskOf(sessionId))) return setSummary(sessionId, null);
  if (writing.has(sessionId)) return void writing.set(sessionId, true);
  tried.add(sessionId);
  do {
    writing.set(sessionId, false);
    await write(sessionId).catch((err) => reportSilentError("solo.summary", err));
  } while (writing.get(sessionId));
  writing.delete(sessionId);
}

/** Tasks that are to have a summary and have none, or one too long for the time nothing has happened. */
export function tasksWithoutSummary(): string[] {
  const old = Date.now() - STALE_SHORT_MS;
  return sessions()
    .filter((session) => shownAsCard(session) && !tried.has(session.id) && (!session.summary || (session.updatedAt < old && session.summary.length > SUMMARY_STALE_MAX_CHARS)))
    .slice(0, MOST_AT_START)
    .map((session) => session.id);
}

let filling = false;
/** One after the other. */
export async function fillSummaries(): Promise<void> {
  if (filling) return;
  filling = true;
  try {
    for (let [next] = tasksWithoutSummary(); next; [next] = tasksWithoutSummary()) await renewSummary(next);
  } finally {
    filling = false;
  }
}
