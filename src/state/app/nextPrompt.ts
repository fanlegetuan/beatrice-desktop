/**
 * [INPUT]:  Turns that end well, and a composer that is open and empty.
 * [OUTPUT]: `nextPromptOf`: what the user may want to write next, as a model guesses it, to be taken with Tab. `offerNextPrompt` after a
 *           turn, `guessNextPrompt` once somebody looks: only then the model is asked, once per turn. `dropNextPrompt`: it is over.
 * [POS]:    `src/state/app/`, offered by `afterTurn.ts`, shown by `ComposerRichInput.tsx`; off with the setting of the same name.
 *           Upstream: `lib/promptRecommendationStore.ts`, `main/maker-ipc/promptPrediction.ts`. Kept only while the app runs.
 */
import { signal, untracked } from "nsh";
import { PREDICTION_CONTEXT_MAX_CHARS, PREDICTION_RECENT_PAIRS, PREDICTION_RETRY_DELAY_MS, buildConversationContext, buildPredictionPrompt } from "../../agent/upstream/nextPrompt";
import { promptRecommendationEnabled } from "../models/settingsAdvancedBatchModel";
import { currentLocale } from "../../i18n";
import { runModelOneshot } from "../../transport/nodeM3Client";
import { reportSilentError } from "../diagnosticsStore";
import { connectionMode, credentials, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, sessionWorkdir, workspaces } from "./coreSignals";
import { oneLineOf } from "./sessionTitle";

const LONGEST = 140;
const LONGEST_ANSWER = 512;
const MOST_TOKENS = 96;

interface Offer {
  state: "offered" | "asked" | "ready";
  text: string;
}
const offers = signal<ReadonlyMap<string, Offer>>(new Map());
registerAccountResetHook(() => offers.set(new Map()));

const put = (sessionId: string, offer: Offer | null): void => {
  if (!offer && !untracked(offers).has(sessionId)) return;
  offers.update((all) => {
    const next = new Map(all);
    if (offer) next.set(sessionId, offer);
    else next.delete(sessionId);
    return next;
  });
};

export const offerNextPrompt = (sessionId: string): void => put(sessionId, { state: "offered", text: "" });
export const dropNextPrompt = (sessionId: string): void => put(sessionId, null);

export const nextPromptOf = (sessionId: string): string => {
  const offer = promptRecommendationEnabled() ? offers().get(sessionId) : undefined;
  return offer?.state === "ready" ? offer.text : "";
};
export const isNextPromptOffered = (sessionId: string): boolean => promptRecommendationEnabled() && offers().get(sessionId)?.state === "offered";

function questionAbout(sessionId: string): string {
  const session = sessions().find((entry) => entry.id === sessionId);
  const workspace = workspaces().find((entry) => entry.id === session?.workspaceId);
  const said = (messagesBySession()[sessionId] ?? []).filter((message) => !message.systemCard).map((message) => ({ role: message.role, content: message.userPromptText ?? message.content }));
  const context = buildConversationContext(said, PREDICTION_RECENT_PAIRS);
  if (!session || !workspace || !context) return "";
  const locale = currentLocale();
  const { system, user } = buildPredictionPrompt(context, locale === "en-US" ? "en" : locale, sessionWorkdir(session, workspace));
  // The server takes one text.
  return `${system}\n\n${user.slice(-(PREDICTION_CONTEXT_MAX_CHARS + 1024))}`;
}

export async function guessNextPrompt(sessionId: string): Promise<void> {
  const creds = credentials();
  const engine = sessions().find((entry) => entry.id === sessionId)?.engine;
  if (offers().get(sessionId)?.state !== "offered" || connectionMode() !== "real" || !creds || !engine) return;
  const question = questionAbout(sessionId);
  if (!question) return dropNextPrompt(sessionId);
  const asked: Offer = { state: "asked", text: "" };
  put(sessionId, asked);
  // Another turn or message in between has taken this one's place.
  const wanted = (): boolean => offers().get(sessionId) === asked && promptRecommendationEnabled();
  const ask = () =>
    runModelOneshot(creds, question, engine, { maxTokens: MOST_TOKENS }, refreshCurrentCredentials).then(
      ({ text }) => text,
      (err: unknown) => {
        reportSilentError("solo.nextPrompt", err);
        return "";
      },
    );
  let answer = await ask();
  if (!answer.trim() && wanted()) {
    await new Promise((resolve) => setTimeout(resolve, PREDICTION_RETRY_DELAY_MS));
    if (wanted()) answer = await ask();
  }
  if (!wanted()) return;
  const text = [...(oneLineOf(answer, LONGEST_ANSWER) ?? "")].slice(0, LONGEST).join("");
  put(sessionId, text ? { state: "ready", text } : null);
}
