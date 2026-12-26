/**
 * [INPUT]:  `/review` in a task: its conversation, what has changed in its folder, what was attached.
 * [OUTPUT]: `startReview`: a task of its own without any memory, that can only read, looks at the result; its answer comes back on a
 *           card (`systemCard` `review`), and the agent of the task checks what was found and mends it. `settleReview` after a
 *           reviewer's turn; `closeLostReviews` for those the last run of the app has left open.
 * [POS]:    `src/state/app/`, driven by `soloTurnActions.ts` and `afterTurn.ts`. The words are upstream's (`src/agent/upstream/review*.ts`).
 *           Upstream: `main/maker-ipc/reviewStartHandler.ts`, `main/reviewer/`.
 */
import { closeLiveAgent } from "../../agent/agentManager";
import { splitReviewFindingsMarker } from "../../agent/upstream/reviewFindingsMarker";
import { buildReviewFollowUpMessage } from "../../agent/upstream/reviewFollowUp";
import { buildReviewPrompt, type ReviewContextMessage } from "../../agent/upstream/reviewPrompt";
import type { ReviewReplyLanguage } from "../../agent/upstream/reviewReplyLanguage";
import type { FileDiff } from "../../agent/upstream/reviewTypes";
import { isReviewSensitiveCredentialPath } from "../../agent/upstream/sensitivePaths";
import type { ReviewFailureCode } from "../../components/chat/chatCardsModel";
import { showToast } from "../../utils/toast";
import { tr, trVars } from "../../i18n";
import { readFolderEvidence, type FolderEvidence } from "../../transport/nodeM3/reviewEvidenceApi";
import type { ComposerAttachment, SoloMessage, SoloSessionItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { reportSilentError } from "../diagnosticsStore";
import { parseUnifiedDiffFiles, turnChangesByMessageId } from "../soloInteractionStore";
import { connectionMode, credentials, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, sessionWorkdir, syncRealPersistence, workspaces, getAuthEpoch, getNativeStore, isAuthEpochCurrent } from "./coreSignals";
import { finalAnswer } from "./replySteps";
import { appendMessage, isSessionActivelyStreaming, patchMessage, sendSoloMessage, type TurnEnd } from "./soloTurnActions";
import { sessionsContaining } from "../persistence";
import { loadedMessages } from "../messageStore";

const MOST_CONTEXT = 20;
const MOST_TITLE = 120;

interface Review {
  sourceSessionId: string;
  cardId: string;
  workdir: string;
  /** What the review is about; if it is no longer so at the end, its answer is about something else. */
  contextKey: string;
  folderKey: string | null;
  language: ReviewReplyLanguage | null;
}

/** By the task of the reviewer. */
const running = new Map<string, Review>();
let made = 0;
registerAccountResetHook(() => running.clear());

const messagesOf = (sessionId: string): SoloMessage[] => messagesBySession()[sessionId] ?? [];
const taskOf = (sessionId: string): SoloSessionItem | undefined => sessions().find((session) => session.id === sessionId);

function contextOf(sessionId: string): ReviewContextMessage[] {
  return messagesOf(sessionId)
    .filter((message) => !message.systemCard && !message.streaming && !message.errorRecord)
    .map((message) => ({ role: message.role, text: (message.role === "user" ? (message.userPromptText ?? message.content) : finalAnswer(message)).trim() }))
    .filter((message) => message.text)
    .slice(-MOST_CONTEXT);
}

/** What the last reply that changed files did, for a folder without Git. */
function lastChanges(sessionId: string): FileDiff[] {
  const changes = turnChangesByMessageId();
  const last = messagesOf(sessionId).findLast((message) => changes[message.id]?.diff && !changes[message.id]!.undone);
  return (last ? parseUnifiedDiffFiles(changes[last.id]!.diff) : [])
    .filter((file) => !isReviewSensitiveCredentialPath(file.path))
    .map((file) => ({ source: "turn", path: file.path, oldPath: null, status: "modified", additions: file.insertions, deletions: file.deletions, rawHeader: "", rawPatch: file.patch ?? "" }));
}

function patchCard(review: Pick<Review, "sourceSessionId" | "cardId">, data: Record<string, unknown>): void {
  patchMessage(review.sourceSessionId, review.cardId, (card) => (card.systemCard ? { ...card, systemCard: { ...card.systemCard, data: { ...card.systemCard.data, ...data } } } : card));
  syncRealPersistence(review.sourceSessionId, true);
}
const fail = (review: Pick<Review, "sourceSessionId" | "cardId">, failureCode: ReviewFailureCode, more: Record<string, unknown> = {}): void =>
  patchCard(review, { status: "failed", failureCode, completedAt: Date.now(), ...more });

const readFolder = async (workdir: string): Promise<FolderEvidence | null> =>
  // The server has no copy of an SSH project; its files are read by the reviewer.
  workdir.startsWith("awb://") ? readFolderEvidence(credentials()!, workdir, refreshCurrentCredentials) : null;

export async function startReview(source: SoloSessionItem, focus: string, attachments: readonly ComposerAttachment[]): Promise<void> {
  const workspace = workspaces().find((entry) => entry.id === source.workspaceId);
  if (connectionMode() !== "real" || !credentials() || !workspace) return void showToast({ title: tr("review.toast.failed"), tone: "error" });
  if ([...running.values()].some((review) => review.sourceSessionId === source.id)) return void showToast({ title: tr("chat.systemCard.review.running"), tone: "warning" });
  const reviewerId = `sess-review-${Date.now()}-${(made += 1)}`;
  const review: Review = { sourceSessionId: source.id, cardId: `review:${reviewerId}`, workdir: sessionWorkdir(source, workspace), contextKey: JSON.stringify(contextOf(source.id)), folderKey: null, language: null };
  running.set(reviewerId, review);
  const startedAt = Date.now();
  const card = { version: 1, runId: reviewerId, sourceSessionId: source.id, status: "running", startedAt };
  appendMessage(source.id, { id: review.cardId, sessionId: source.id, role: "assistant", content: "", systemCard: { cardType: "review", data: card }, createdAt: startedAt });
  try {
    const folder = await readFolder(review.workdir);
    const context = contextOf(source.id);
    const changes = !folder?.workspace.dirty && !folder?.branch ? lastChanges(source.id) : [];
    if (context.length === 0 && !folder?.workspace.dirty && !folder?.branch && changes.length === 0 && attachments.length === 0 && !focus) {
      throw new Error("The current task has no reviewable content yet");
    }
    const built = buildReviewPrompt({
      focus,
      context,
      workspace: folder?.workspace ?? null,
      branch: folder?.branch ?? null,
      changeSet: changes.length > 0 ? { state: "complete", incompleteReasons: [], diffs: changes } : null,
      artifacts: attachments.map((file) => ({ kind: file.mimeType.startsWith("image/") ? "image" : "file", label: `${file.name}（${file.remotePath}）` })),
    });
    Object.assign(review, { folderKey: folder?.key ?? null, language: built.replyLanguage });
    if (!running.has(reviewerId) || JSON.stringify(contextOf(source.id)) !== review.contextKey || isSessionActivelyStreaming(source.id)) {
      running.delete(reviewerId);
      return fail(review, "source-conversation-changed");
    }
    const { workspaceId, engine, model, effort, fastMode, worktreeBranch, worktreePath } = source;
    const reviewer: SoloSessionItem = {
      id: reviewerId,
      workspaceId,
      title: trVars("review.sessionTitle", { title: source.title }).slice(0, MOST_TITLE),
      engine,
      model,
      effort,
      fastMode,
      worktreeBranch,
      worktreePath,
      permissionMode: "default",
      purpose: { kind: "review", sourceSessionId: source.id },
      updatedAt: Date.now(),
    };
    sessions.set([...sessions(), reviewer]);
    messagesBySession.set({ ...messagesBySession(), [reviewerId]: [] });
    patchCard(review, { reviewerSessionId: reviewerId, targetKind: built.targetKind });
    const about = [
      tr("review.inputSummary.title"),
      [
        trVars("review.inputSummary.directory", { dir: review.workdir }),
        ...(folder?.branch ? [trVars("review.inputSummary.baseline", { base: folder.branch.baseRef })] : []),
        ...(folder?.workspace.dirty ? [tr("review.inputSummary.uncommitted")] : []),
      ].join(" · "),
      ...(attachments.length > 0 ? [trVars("review.inputSummary.artifacts", { count: attachments.length })] : []),
      ...(focus ? [trVars("review.inputSummary.focus", { focus: focus.length > 200 ? `${focus.slice(0, 200)}…` : focus })] : []),
    ].join("\n");
    await sendSoloMessage(about, { sessionId: reviewerId, modelText: built.prompt, literalText: true, independent: true, background: true, attachments, origin: "auto" });
  } catch (err) {
    reportSilentError("solo.review", err);
    if (!running.delete(reviewerId)) return;
    patchCard(review, { status: "failed", error: messageOf(err), completedAt: Date.now() });
    showToast({ title: tr("review.toast.failed"), tone: "error" });
  }
}

/** Why the answer is not about the task as it is now. */
async function staleness(review: Review): Promise<ReviewFailureCode | null> {
  const source = taskOf(review.sourceSessionId);
  const workspace = workspaces().find((entry) => entry.id === source?.workspaceId);
  if (!source || source.archived || !workspace || sessionWorkdir(source, workspace) !== review.workdir) return "source-workspace-changed";
  if (isSessionActivelyStreaming(source.id) || JSON.stringify(contextOf(source.id)) !== review.contextKey) return "source-conversation-changed";
  if (review.folderKey === null) return null;
  const folder = await readFolder(review.workdir).catch((err) => {
    reportSilentError("reviews.readFolder", err);
    return null;
  });
  return folder?.key === review.folderKey ? null : "source-files-changed";
}

async function publish(review: Review, end: TurnEnd): Promise<void> {
  if (end.status === "aborted") return fail(review, "reviewer-closed");
  if (end.status === "failed") return patchCard(review, { status: "failed", error: end.error?.message ?? "", completedAt: Date.now() });
  const { text, findingsCount } = splitReviewFindingsMarker(end.reply ? finalAnswer(end.reply) : "");
  if (!text) return fail(review, "no-visible-result");
  const stale = await staleness(review);
  if (stale) return fail(review, stale, { result: text });
  patchCard(review, { status: "completed", result: text, completedAt: Date.now() });
  if (findingsCount === 0) return;
  await sendSoloMessage(buildReviewFollowUpMessage(text, review.language), { sessionId: review.sourceSessionId, literalText: true, hidden: true, independent: true, background: true, attachments: [], origin: "auto" });
}

/** `true`: the turn was a reviewer's. */
export function settleReview(end: TurnEnd): boolean {
  if (taskOf(end.sessionId)?.purpose?.kind !== "review") return false;
  const review = running.get(end.sessionId);
  running.delete(end.sessionId);
  void closeLiveAgent(end.sessionId);
  if (review) void publish(review, end).catch((err) => reportSilentError("solo.review.publish", err));
  return true;
}

/** Nobody waits for them any more. */
export async function closeLostReviews(): Promise<void> {
  const epoch = getAuthEpoch();
  const some = await sessionsContaining(getNativeStore(), '"cardType":"review"', true);
  if (!isAuthEpochCurrent(epoch)) return;
  for (const { id: sessionId } of sessions()) {
    // Those not read yet only if there is such a card.
    const messages = some && !some.has(sessionId) ? loadedMessages(sessionId) : messagesBySession()[sessionId];
    for (const { id, systemCard } of messages ?? []) {
      if (systemCard?.cardType !== "review" || systemCard.data?.status !== "running") continue;
      if (![...running.values()].some((review) => review.cardId === id)) fail({ sourceSessionId: sessionId, cardId: id }, "interrupted");
    }
  }
}
