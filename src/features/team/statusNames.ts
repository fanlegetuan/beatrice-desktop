/**
 * [INPUT]:  A status of a Team space, or only its key.
 * [OUTPUT]: Its name and description; those the server brings along are shown in the language of the app.
 * [POS]:    `src/features/team/`. Upstream: `issues/pickers.tsx` (`useStatusLabel`).
 */
import { tr } from "../../i18n";
import type { TeamStatusEntry } from "../../transport/types";

const BUILT_IN: ReadonlySet<string> = new Set(["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]);

export function localizedStatusName(status: TeamStatusEntry | undefined, fallbackKey: string): string {
  const key = status?.key || fallbackKey;
  if (BUILT_IN.has(key) && (!status || status.is_system)) return tr(`teamIssues.statusName.${key}`);
  return status?.name || fallbackKey;
}

export function localizedStatusDescription(status: TeamStatusEntry): string {
  const key = status.key ?? "";
  return status.is_system && BUILT_IN.has(key) ? tr(`teamWorkflows.builtinDescriptions.${key}`) : (status.description ?? "");
}
