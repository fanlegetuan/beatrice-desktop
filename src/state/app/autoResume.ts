/**
 * [INPUT]:  Turns that broke off (`TurnEnd`), and the quota of the account.
 * [OUTPUT]: `resumeTurn`: a turn cut off by the network, an overloaded model or an empty answer goes on by itself, a few times and not
 *           too fast. `resumeAfterQuota`: one stopped for the quota goes on when there is some again; `watchQuota` picks up
 *           what was waiting when the app was closed. `forgetResume`: the user has taken over.
 * [POS]:    `src/state/app/`, driven by `afterTurn.ts`. What the user sees are the cards `auto-resume*` and the error banner.
 *           Upstream: `maker-ipc/{interruptedTurnAutoResume,silentStopAutoResume}.ts`, `main/awb/quotaAutoResume.ts`.
 */
import { AWB_QUOTA_EXCEEDED_REASON, SILENT_STOP_EXHAUSTED_REASON } from "../models/chatErrorsModel";
import { soloQuotaAutoResume } from "../models/settingsAdvancedBatchModel";
import { fetchQuotaStatus } from "../../transport/nodeClient";
import type { SoloMessage } from "../../transport/types";
import { setLiveSessionError } from "../chatBannersStore";
import { reportSilentError } from "../diagnosticsStore";
import { queuedMessagesBySession, setErrorRetryText } from "../soloInteractionStore";
import { CONTINUE_AFTER_ERROR, CONTINUE_AFTER_QUOTA } from "./agentText";
import { connectionMode, credentials, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, syncRealPersistence } from "./coreSignals";
import { hasQuotaGoals, resumeQuotaGoals } from "./goals";
import { appendMessage, isSessionActivelyStreaming, lastSentTo, patchMessage, sendSoloMessage, type TurnEnd } from "./soloTurnActions";
import { lastErrorOf } from "../messageStore";

const MOST_IN_A_ROW = 5;
/** Without the user in between, also if the model gets a little further each time. */
const MOST_ALONE = 10;
const MOST_SILENT = 2;
const waitFor = (attempt: number): number => Math.min(Math.round(3_000 * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5)), 20_000);

interface Attempts {
  inARow: number;
  alone: number;
  silent: number;
  total: number;
  /** The card of the attempt that is under way. */
  card?: string;
  timer?: ReturnType<typeof setTimeout>;
}
const attempts = new Map<string, Attempts>();
let cards = 0;

const messagesOf = (sessionId: string): SoloMessage[] => messagesBySession()[sessionId] ?? [];
const hasWork = (reply: SoloMessage | undefined): boolean => Boolean(reply?.content.trim() || reply?.toolCalls?.length);

function patchCard(sessionId: string, outcome: "succeeded" | "failed"): void {
  const state = attempts.get(sessionId);
  if (!state?.card) return;
  patchMessage(sessionId, state.card, (card) => (card.systemCard ? { ...card, systemCard: { ...card.systemCard, cardType: "auto-resume", data: { ...card.systemCard.data, outcome } } } : card));
  syncRealPersistence(sessionId);
  state.card = undefined;
}

/** The error is no longer the end of it: it stands on the card. */
function takeErrorAway(end: TurnEnd): void {
  const { sessionId, reply } = end;
  setErrorRetryText(sessionId, undefined);
  setLiveSessionError(sessionId, null);
  const list = messagesOf(sessionId);
  const kept = list.flatMap((message, index) => {
    if (message.id === reply?.id) return hasWork(message) ? [{ ...message, errorRecord: undefined }] : [];
    // An answer that had begun keeps its text, and the error stands in a row of its own behind it.
    return index === list.length - 1 && message.errorRecord && !message.content ? [] : [message];
  });
  messagesBySession.set({ ...messagesBySession(), [sessionId]: kept });
}

/** `true`: the turn goes on by itself, nothing else has to care about it. */
export function resumeTurn(end: TurnEnd): boolean {
  const { sessionId, reply } = end;
  const state = attempts.get(sessionId) ?? { inARow: 0, alone: 0, silent: 0, total: 0 };
  attempts.set(sessionId, state);
  const broken = end.status === "failed" && (end.error?.cause === "interrupted" || end.error?.cause === "overload");
  if (hasWork(reply)) state.inARow = 0;
  if (!broken && !end.silent) {
    if (end.status === "success") Object.assign(state, { inARow: 0, silent: 0 });
    patchCard(sessionId, end.status === "success" ? "succeeded" : "failed");
    return false;
  }
  patchCard(sessionId, "failed");
  const session = sessions().find((entry) => entry.id === sessionId);
  if (!session || session.archived || session.purpose?.kind === "review" || (queuedMessagesBySession()[sessionId]?.length ?? 0) > 0) return false;
  if (end.silent ? state.silent >= MOST_SILENT : state.inARow >= MOST_IN_A_ROW || state.alone >= MOST_ALONE) {
    if (end.silent) setLiveSessionError(sessionId, { message: "The model answered nothing.", reason: SILENT_STOP_EXHAUSTED_REASON, retryText: null });
    return false;
  }
  state.inARow += 1;
  state.alone += 1;
  state.total += 1;
  if (end.silent) state.silent += 1;
  // As long as nothing was done, what was sent goes out again.
  const text = (!hasWork(reply) && !end.silent ? lastSentTo(sessionId) : undefined) ?? CONTINUE_AFTER_ERROR;
  takeErrorAway(end);
  const card = `msg-sys-resume-${Date.now()}-${(cards += 1)}`;
  state.card = card;
  const progress = end.silent ? {} : { ...(end.error ? { error: end.error.message } : {}), attempt: state.inARow, maxAttempts: MOST_IN_A_ROW, sessionTotal: state.total };
  appendMessage(sessionId, { id: card, sessionId, role: "assistant", content: "", systemCard: { cardType: "auto-resume-pending", data: progress }, createdAt: Date.now() });
  clearTimeout(state.timer);
  state.timer = setTimeout(
    () => {
      state.timer = undefined;
      if (isSessionActivelyStreaming(sessionId) || !messagesOf(sessionId).some((message) => message.id === card)) return;
      patchMessage(sessionId, card, (message) => ({ ...message, systemCard: { cardType: "auto-resume", data: progress } }));
      void sendSoloMessage(text, { sessionId, independent: true, literalText: true, hidden: true, background: true, attachments: [], origin: end.origin === "goal" ? "goal" : "auto" });
    },
    end.silent ? 0 : waitFor(state.inARow),
  );
  return true;
}

/** The user has written, or cleared the conversation. */
export function forgetResume(sessionId: string): void {
  const state = attempts.get(sessionId);
  if (state?.timer) {
    clearTimeout(state.timer);
    patchCard(sessionId, "failed");
  }
  attempts.delete(sessionId);
  waiting.delete(sessionId);
  keepWatching();
}

/* The quota of the account. */

const POLL_MS = 60_000;
const SPREAD_MS = 60_000;
/** Barely below the limit it would be used up again at once. */
const RECOVERED = 0.9;

/** When to look first; 0: whenever the quota is there again. */
const waiting = new Map<string, number>();
let poll: ReturnType<typeof setInterval> | null = null;

registerAccountResetHook(() => {
  for (const { timer } of attempts.values()) clearTimeout(timer);
  attempts.clear();
  waiting.clear();
  keepWatching();
});

/** Looks every minute as long as somebody waits. */
export function keepWatching(): void {
  const needed = waiting.size > 0 || hasQuotaGoals();
  if (needed && !poll) poll = setInterval(() => void look(), POLL_MS);
  if (!needed && poll) {
    clearInterval(poll);
    poll = null;
  }
}

const quotaError = (sessionId: string) => {
  const error = lastErrorOf(sessionId);
  return error?.reason === AWB_QUOTA_EXCEEDED_REASON && error.quotaResumeAt != null ? error : undefined;
};
const stoppedForQuota = (sessionId: string): SoloMessage | undefined => (quotaError(sessionId) ? messagesOf(sessionId).at(-1) : undefined);

async function look(): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds || (waiting.size === 0 && !hasQuotaGoals())) return keepWatching();
  const status = await fetchQuotaStatus(creds, refreshCurrentCredentials).catch((err) => {
    reportSilentError("solo.quotaStatus", err);
    return null;
  });
  if (!status || status.exceeded) return;
  const recovered = status.limit == null || status.used <= RECOVERED * status.limit;
  for (const [sessionId, at] of [...waiting]) {
    // At the time the server has named it need not have fallen far.
    if (recovered || (at > 0 && Date.now() >= at)) goOnWithQuota(sessionId);
  }
  if (recovered) resumeQuotaGoals();
  keepWatching();
}

function goOnWithQuota(sessionId: string): void {
  waiting.delete(sessionId);
  const tail = stoppedForQuota(sessionId);
  // Taken back by the user, or answered otherwise.
  if (!tail || !soloQuotaAutoResume() || isSessionActivelyStreaming(sessionId)) return;
  const list = messagesOf(sessionId);
  const asked = list[list.indexOf(tail) - 1];
  // The message was refused before the agent had it.
  const refused = !hasWork(tail) && asked?.role === "user";
  setLiveSessionError(sessionId, null);
  setErrorRetryText(sessionId, undefined);
  messagesBySession.set({
    ...messagesBySession(),
    [sessionId]: list.flatMap((message) => (message.id !== tail.id ? [message] : hasWork(message) ? [{ ...message, errorRecord: undefined }] : [])),
  });
  appendMessage(sessionId, { id: `msg-sys-quota-${Date.now()}`, sessionId, role: "assistant", content: "", systemCard: { cardType: "auto-resume", data: { kind: "awb-quota" } }, createdAt: Date.now() });
  void sendSoloMessage(refused ? (lastSentTo(sessionId) ?? asked.content) : CONTINUE_AFTER_QUOTA, { sessionId, independent: true, literalText: true, hidden: true, background: true, attachments: [], origin: "auto" });
}

export function resumeAfterQuota(sessionId: string, resetAt: number | null): void {
  const at = resetAt !== null && resetAt > Date.now() ? resetAt + Math.random() * SPREAD_MS : 0;
  if (soloQuotaAutoResume()) waiting.set(sessionId, at);
  if (at > 0) setTimeout(() => void look(), Math.min(at - Date.now(), 2_147_483_647));
  keepWatching();
}

/** After the tasks have been read from this computer. */
export function watchQuota(): void {
  if (connectionMode() !== "real") return;
  for (const session of sessions()) {
    const error = session.archived ? undefined : quotaError(session.id);
    if (error && session.goal?.status !== "usageLimited") resumeAfterQuota(session.id, error.quotaResumeAt || null);
  }
  keepWatching();
}
