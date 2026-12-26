/**
 * [INPUT]:  The goals of tasks (`SoloSessionItem.goal`) and how each turn ends.
 * [OUTPUT]: Sends the task on, turn after turn, until the agent says the goal is met, needs somebody, or a limit is reached.
 *           `settleGoalTurn` after every turn, `wakeGoal` when a task is opened, `resumeQuotaGoals` once there is quota again.
 * [POS]:    `src/state/app/`, driven by `afterTurn.ts`. What a turn means is decided by upstream's own rules
 *           (`src/agent/upstream/goal*.ts`). Upstream: `main/goal-host/controller.ts`.
 */
import { decideNextGoalState, deriveObjectiveFromAnswers, questionsLookLikeGoalClarification, type TurnOutcome } from "../../agent/upstream/goalDecision";
import { AWB_QUOTA_RESUME_NOTE, buildContinuationDirective, buildFirstTurnDirective } from "../../agent/upstream/goalDirective";
import { AWB_QUOTA_LAST_REASON, MAX_CONSECUTIVE_OVERLOAD_TURNS, OVERLOAD_LAST_REASON, OVERLOAD_RESUME_DELAY_MS } from "../../agent/upstream/goalLimits";
import { parseVerdict } from "../../agent/upstream/goalVerdict";
import type { SoloGoalInfo, SoloMessage } from "../../transport/types";
import { pendingAskBySession, pendingPlanBySession, queuedMessagesBySession } from "../soloInteractionStore";
import { connectionMode, registerAccountResetHook, sessions, syncRealPersistence } from "./coreSignals";
import { appendMessage, isSessionActivelyStreaming, sendSoloMessage, type TurnEnd } from "./soloTurnActions";
import { isGoalOverBudget, onGoalChange } from "./workspaceActions";

const SOON_MS = 150;
/** Something holds the task that does not end with a turn. */
const HELD_MS = 5_000;
const LONGEST_TIMER = 2_147_483_647;

type Timer = ReturnType<typeof setTimeout>;
const next = new Map<string, Timer>();
const resets = new Map<string, Timer>();
/** Goals nobody has seen yet: the next turn shows them as a message of the user. */
const unsaid = new Map<string, NonNullable<SoloMessage["goalObjective"]>>();
const overloads = new Map<string, number>();
const afterQuota = new Set<string>();
/** The user has already said which goal is meant. */
const clarified = new Set<string>();

registerAccountResetHook(() => {
  for (const timer of [...next.values(), ...resets.values()]) clearTimeout(timer);
  for (const store of [next, resets, unsaid, overloads, afterQuota, clarified]) store.clear();
});

const taskOf = (sessionId: string) => sessions().find((session) => session.id === sessionId);

function patchGoal(sessionId: string, patch: Partial<SoloGoalInfo> | null): void {
  sessions.set(
    sessions().map((session) =>
      session.id === sessionId && session.goal ? { ...session, goal: patch ? { ...session.goal, ...patch, updatedAt: Date.now() } : null } : session,
    ),
  );
  syncRealPersistence(sessionId);
}

const stopWaiting = (timers: Map<string, Timer>, sessionId: string): void => {
  clearTimeout(timers.get(sessionId));
  timers.delete(sessionId);
};

function soon(sessionId: string, ms = SOON_MS): void {
  stopWaiting(next, sessionId);
  next.set(
    sessionId,
    setTimeout(() => {
      next.delete(sessionId);
      void goOn(sessionId);
    }, ms),
  );
}

async function goOn(sessionId: string): Promise<void> {
  const session = taskOf(sessionId);
  const goal = session?.goal;
  if (!session || session.archived || goal?.status !== "active" || connectionMode() !== "real") return;
  if (isGoalOverBudget(goal)) return patchGoal(sessionId, { status: "budgetLimited", lastReason: "budget limit reached" });
  // The end of that turn brings us back.
  if (isSessionActivelyStreaming(sessionId)) return;
  if ((queuedMessagesBySession()[sessionId]?.length ?? 0) > 0 || pendingAskBySession()[sessionId] || pendingPlanBySession()[sessionId]) return soon(sessionId, HELD_MS);
  const said = unsaid.get(sessionId);
  const directive = (goal.turnsUsed ?? 0) === 0 ? buildFirstTurnDirective(goal.objective, { maxTurns: goal.maxTurns }) : buildContinuationDirective(goal.objective, goal.lastReason);
  const text = afterQuota.delete(sessionId) ? `${AWB_QUOTA_RESUME_NOTE}\n\n${directive}` : directive;
  unsaid.delete(sessionId);
  await sendSoloMessage(said ? goal.objective : text, {
    sessionId,
    independent: true,
    literalText: true,
    attachments: [],
    origin: "goal",
    background: said !== "set",
    ...(said ? { modelText: text, goalObjective: said } : { hidden: true }),
  });
}

function resumeAt(sessionId: string, at: number): void {
  stopWaiting(resets, sessionId);
  resets.set(
    sessionId,
    setTimeout(() => {
      resets.delete(sessionId);
      resumeLimited(sessionId);
    }, Math.min(Math.max(0, at - Date.now()), LONGEST_TIMER)),
  );
}

function resumeLimited(sessionId: string): void {
  const goal = taskOf(sessionId)?.goal;
  if (goal?.status !== "usageLimited") return;
  const over = isGoalOverBudget(goal);
  if (!over) {
    const kind = goal.lastReason === OVERLOAD_LAST_REASON ? "capacity-resumed" : "usage-resumed";
    appendMessage(sessionId, { id: `msg-sys-goal-${Date.now()}`, sessionId, role: "assistant", content: "", systemCard: { cardType: "goal-resumed", data: { kind } }, createdAt: Date.now() });
  }
  if (goal.lastReason === AWB_QUOTA_LAST_REASON) afterQuota.add(sessionId);
  patchGoal(sessionId, { status: "active", usageResetAt: null });
  soon(sessionId);
}

export const hasQuotaGoals = (): boolean => sessions().some(({ goal }) => goal?.status === "usageLimited" && goal.lastReason === AWB_QUOTA_LAST_REASON);

export function resumeQuotaGoals(): void {
  for (const { id, goal } of sessions()) if (goal?.status === "usageLimited" && goal.lastReason === AWB_QUOTA_LAST_REASON) resumeLimited(id);
}

/** A task that is opened goes on where it was; one that waits for its quota is waited for again. */
export function wakeGoal(sessionId: string): void {
  const goal = taskOf(sessionId)?.goal;
  if (goal?.status === "active" && !next.has(sessionId)) soon(sessionId);
  if (goal?.status === "usageLimited" && goal.usageResetAt && !resets.has(sessionId)) resumeAt(sessionId, goal.usageResetAt);
}

/** `true`: the goal answers for this turn, also if it is not met. */
export function settleGoalTurn(end: TurnEnd): boolean {
  const { sessionId, error } = end;
  const goal = taskOf(sessionId)?.goal;
  if (goal?.status !== "active") return false;
  const overload = error?.cause === "overload";
  const streak = overload ? (overloads.get(sessionId) ?? 0) + 1 : 0;
  if (overload) overloads.set(sessionId, streak);
  else overloads.delete(sessionId);
  const origin = end.origin === "goal" ? "goal" : "other";
  const errorKind = error?.quota || error?.cause === "usage-limit" ? "usage_limit" : overload && streak < MAX_CONSECUTIVE_OVERLOAD_TURNS ? "overload" : undefined;
  const outcome: TurnOutcome = {
    origin,
    sawToolUse: (end.reply?.toolCalls?.length ?? 0) > 0,
    tokensThisTurn: (end.reply?.usage?.inputTokens ?? 0) + (end.reply?.usage?.outputTokens ?? 0),
    verdict: origin === "goal" ? parseVerdict(end.reply?.content) : null,
    errored: end.status !== "success",
    ...(end.status === "aborted" ? { errorMessage: "aborted" } : error ? { errorMessage: error.message } : {}),
    ...(errorKind ? { errorKind } : {}),
  };
  const decision = decideNextGoalState(
    {
      status: "active",
      turnsUsed: goal.turnsUsed ?? 0,
      tokensUsed: goal.tokensUsed ?? 0,
      noProgressStreak: goal.noProgressStreak ?? 0,
      budgetTokens: goal.budgetTokens ?? null,
      maxTurns: goal.maxTurns ?? null,
      noProgressLimit: goal.noProgressLimit ?? null,
    },
    outcome,
  );
  const { turnsUsed, tokensUsed, noProgressStreak } = decision;
  if (decision.status === "complete") {
    const data = { turnsUsed, tokensUsed, elapsedMs: Math.max(0, Date.now() - (goal.startedAt ?? goal.updatedAt)), reason: decision.lastReason };
    appendMessage(sessionId, { id: `msg-sys-goal-${Date.now()}`, sessionId, role: "assistant", content: "", systemCard: { cardType: "goal-complete", data }, createdAt: Date.now() });
    patchGoal(sessionId, null);
    return true;
  }
  const refined = decision.shouldFire && !clarified.has(sessionId) ? outcome.verdict?.refinedObjective?.trim() : "";
  const usageResetAt = decision.status !== "usageLimited" ? null : overload ? Date.now() + OVERLOAD_RESUME_DELAY_MS : (error?.quota ? error.quota.resetAt : error?.resetAt) ?? null;
  patchGoal(sessionId, {
    status: decision.status,
    lastReason: error?.quota ? AWB_QUOTA_LAST_REASON : decision.lastReason,
    turnsUsed,
    tokensUsed,
    noProgressStreak,
    usageResetAt,
  });
  if (refined && refined !== goal.objective) rename(sessionId, refined);
  if (decision.shouldFire) soon(sessionId);
  else if (usageResetAt !== null) resumeAt(sessionId, usageResetAt);
  return true;
}

function rename(sessionId: string, objective: string): void {
  patchGoal(sessionId, { objective });
  appendMessage(sessionId, { id: `msg-u-goal-${Date.now()}`, sessionId, role: "user", content: objective, goalObjective: "updated", createdAt: Date.now() });
}

/** The first turn asks what is meant by a vague goal; the answer is the goal from then on. */
export function clarifyGoal(sessionId: string, questions: ReadonlyArray<{ options?: Array<{ label: string }> }>, answers: Record<string, string>): void {
  const goal = taskOf(sessionId)?.goal;
  if (goal?.status !== "active" || (goal.turnsUsed ?? 0) > 0 || clarified.has(sessionId) || !questionsLookLikeGoalClarification(questions, goal.objective)) return;
  const answer = deriveObjectiveFromAnswers(answers);
  if (!answer) return;
  clarified.add(sessionId);
  if (answer !== goal.objective) rename(sessionId, answer);
}

onGoalChange((sessionId, change) => {
  stopWaiting(resets, sessionId);
  if (change === "set" || change === "updated") unsaid.set(sessionId, change);
  if (change === "set") clarified.delete(sessionId);
  if (change === "paused" || change === "cleared") {
    stopWaiting(next, sessionId);
    unsaid.delete(sessionId);
    return;
  }
  overloads.delete(sessionId);
  soon(sessionId);
});
