/**
 * INPUT:  What was typed as the token budget of a goal.
 * OUTPUT: `parseGoalBudget`, whether it can be saved and as what (`null`: no limit).
 * POS:    The new-goal dialog and the page of a goal, with the limits of upstream's `validBudget` (`goals/model.ts`).
 */
const MOST_TOKENS = 1e15;

export function parseGoalBudget(text: string): { valid: boolean; value: number | null } {
  const typed = text.trim();
  if (!typed) return { valid: true, value: null };
  const number = Number(typed);
  if (!Number.isInteger(number) || number < 1 || number > MOST_TOKENS) return { valid: false, value: null };
  return { valid: true, value: number };
}
