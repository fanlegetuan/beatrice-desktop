/**
 * [INPUT]:  What an agent got as a message of the user, as the server has written it down.
 * [OUTPUT]: `spokenText`: what the user said in it; "" for a message of the app itself. `picturesNote` and the texts the app sends itself.
 * [POS]:    `src/state/app/`, a leaf. The other direction is `withContext` in `turnContext.ts`.
 *           Upstream: `maker-shared/src/syntheticTrigger.ts` for the texts.
 */
const TRIGGER = "[UI_ACTION_TRIGGER]";
const GO_ON =
  " Review the conversation above to determine how far the task progressed, then continue from where it left off." +
  " Do not repeat steps that already completed and had external effects (messages or comments already sent, commits already pushed, files already written).";

export const CONTINUE_AFTER_ERROR = `${TRIGGER} The previous turn errored partway through.${GO_ON}`;
export const CONTINUE_AFTER_APP_EXIT = `${TRIGGER} The previous turn was interrupted because the app exited mid-run.${GO_ON}`;
/** Beatrice has stopped the turn; without this the agent takes it for the user's wish. */
export const CONTINUE_AFTER_QUOTA =
  `${TRIGGER} The previous turn was stopped by Beatrice because the account's token quota ran out. It was NOT stopped by the user, and the user has not asked you to wait.` +
  ` The quota has been restored.${GO_ON}`;

/** What other tasks named in the message say. */
const REFERENCES = /\s*SESSION_REFERENCE_DATA_V1\njson_utf16_length=\d+\n[\s\S]*$/;
/** The message names its files for later; Claude would open pictures it has already seen. */
export const picturesNote = (names: readonly string[]): string =>
  `[Attached pictures] Already part of this message, in this order: ${names.join(", ")}. There is no need to read their files.`;
const PICTURES_NOTE = /\s*\[Attached pictures\] Already part of this message, in this order: [\s\S]*$/;
const LANGUAGE_NOTE = /\s*\[UI language\] System note appended each turn\.[\s\S]*$/;
/** Notes before the message end with one of these. */
const NOTES_END = /^[\s\S]*(?:== End of (?:handoff|rebuild|fork) note; the user's new message follows ==|== (?:对账说明|状态说明|交接说明|上下文重建说明)结束,以下是用户的新消息 ==)\s*/;
const OWN = [TRIGGER, "[/learn] Distill a reusable skill", "[Goal] Continue working toward this goal:", "[Goal] Note:", "[Review result]"];
const FIRST_GOAL = /^\[Goal\] Work autonomously toward this goal across multiple turns until it is met:\s*([\s\S]*?)\s*\n---\n/;

export function spokenText(text: string): string {
  const said = text.replace(PICTURES_NOTE, "").replace(LANGUAGE_NOTE, "").replace(REFERENCES, "").replace(NOTES_END, "").trim();
  const goal = FIRST_GOAL.exec(said);
  if (goal) return goal[1]!.trim();
  return OWN.some((start) => said.startsWith(start)) ? "" : said;
}
