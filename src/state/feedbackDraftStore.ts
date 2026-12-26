/**
 * [INPUT]:  Feedback an agent has put together.
 * [OUTPUT]: `askAboutFeedback`: what the user makes of it, and `feedbackDraft` for the dialog that asks.
 * [POS]:    `src/state/`. Upstream: `main/github-issue/issueConfirmBridge.ts`.
 */
import { signal } from "nsh";

export interface FeedbackDraft {
  title: string;
  body: string;
  type: "bug" | "feature";
  publicName: string;
}
export type FeedbackAnswer = { confirmed: true; draft: FeedbackDraft } | { confirmed: false; reason: "cancelled" | "timeout" };

interface Asked {
  id: number;
  draft: FeedbackDraft;
  answer: (answer: FeedbackAnswer) => void;
}

let asked = 0;
const waiting = signal<readonly Asked[]>([]);
export const feedbackDraft = (): Asked | null => waiting()[0] ?? null;

export function askAboutFeedback(draft: FeedbackDraft, timeoutMs: number): Promise<FeedbackAnswer> {
  return new Promise((resolve) => {
    const id = (asked += 1);
    const answer = (value: FeedbackAnswer) => {
      clearTimeout(timer);
      waiting.set(waiting().filter((entry) => entry.id !== id));
      resolve(value);
    };
    const timer = setTimeout(() => answer({ confirmed: false, reason: "timeout" }), timeoutMs);
    waiting.set([...waiting(), { id, draft, answer }]);
  });
}
