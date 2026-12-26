/**
 * [INPUT]:  Every end of a turn, and the start of the app.
 * [OUTPUT]: `resumeAtStart`; and, by being loaded, who goes on with a task when its agent has stopped. Reviews and skills answer to whoever asked
 *           for them; what broke off is taken up again; then the goal of the task has its say. Then the user: what they may write next.
 * [POS]:    `src/state/app/`, the only listener of `onTurnEnd`; loaded by `authLifecycle.ts`.
 */
import { forgetResume, keepWatching, resumeAfterQuota, resumeTurn, watchQuota } from "./autoResume";
import { sessions } from "./coreSignals";
import { settleGoalTurn } from "./goals";
import { dropNextPrompt, offerNextPrompt } from "./nextPrompt";
import { renewSummary } from "./pinnedSummaries";
import { resumeLearning, settleLearnTurn } from "./learning";
import { closeLostReviews, settleReview } from "./reviews";
import { queuedMessagesBySession } from "../soloInteractionStore";
import { onTurnEnd, type TurnEnd } from "./soloTurnActions";
import { reportSilentError } from "../diagnosticsStore";
import "./taskCommands";

function follow(end: TurnEnd): void {
  dropNextPrompt(end.sessionId);
  if (settleReview(end)) return;
  const pursued = sessions().find((session) => session.id === end.sessionId)?.goal?.status === "active";
  // For an overloaded model a goal has more patience.
  if (!(pursued && end.error?.cause === "overload") && resumeTurn(end)) return;
  settleLearnTurn(end);
  void renewSummary(end.sessionId);
  if (settleGoalTurn(end)) keepWatching();
  else if (end.error?.quota) resumeAfterQuota(end.sessionId, end.error.quota.resetAt);
  else if (end.status === "success" && isOver(end)) offerNextPrompt(end.sessionId);
}

/** Nothing goes on by itself: neither what waits to be sent nor what the agent has left running. */
const isOver = ({ sessionId, reply }: TurnEnd): boolean =>
  (queuedMessagesBySession()[sessionId]?.length ?? 0) === 0 && !(reply?.agentTasks ?? []).some((task) => task.status === "running");

onTurnEnd(follow, (sessionId) => {
  forgetResume(sessionId);
  dropNextPrompt(sessionId);
});

/** What the last run of the app has left behind. */
export function resumeAtStart(): void {
  void closeLostReviews().catch((err) => reportSilentError("solo.reviews.lost", err));
  resumeLearning();
  watchQuota();
}
