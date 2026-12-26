/**
 * [INPUT]:  Whether the search is open and what is typed (`commandPaletteStore`), the open space.
 * [OUTPUT]: The search of the team space: the server is asked for issues and projects a moment after the typing stops.
 * [POS]:    `src/features/team/search/`; `components/CommandPalette.tsx` shows it in team mode.
 */
import { effect, linkedSignal, untracked, type JSX } from "nsh";
import { PaletteDialog } from "../../../components/palette/PaletteDialog";
import { tr } from "../../../i18n";
import { activeSpace, activeSpaceId, connectionMode, credentials, getAuthEpoch, isAuthEpochCurrent, refreshCurrentCredentials } from "../../../state/appStore";
import { closeCommandPalette, commandPaletteOpen, commandPaletteQuery, parseCommandPaletteQuery } from "../../../state/commandPaletteStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { loadRecentTeamItems } from "../../../state/teamRecentStore";
import { searchTeamSpace, type TeamSpaceSearchResult } from "../../../transport/teamClient";
import { markParts } from "./searchMatch";
import { teamSearchRows } from "./teamSearchRows";

const NOTHING: TeamSpaceSearchResult = { issues: [], projects: [] };

export function TeamSearch(): JSX.Element {
  const asked = () => parseCommandPaletteQuery(commandPaletteQuery());
  const guest = () => activeSpace()?.role === "guest";
  /** `>` and `@` are answered from what is here. */
  const forServer = () => {
    const { scope, text } = asked();
    return connectionMode() === "real" && !guest() && (scope === null || scope === "issues") ? text : "";
  };
  const answer = linkedSignal<{ query: string; result: TeamSpaceSearchResult; failed?: boolean }>(() => {
    const text = commandPaletteOpen() ? forServer() : "";
    const spaceId = activeSpaceId();
    if (!text || !spaceId) return { query: "", result: NOTHING };
    return { query: "", result: NOTHING };
  });

  effect(() => {
    if (commandPaletteOpen()) void loadRecentTeamItems(activeSpaceId());
  });
  effect(() => {
    const text = commandPaletteOpen() ? forServer() : "";
    const spaceId = activeSpaceId();
    const creds = untracked(credentials);
    if (!text || !creds || !spaceId) {
      return;
    }
    const epoch = getAuthEpoch();
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isAuthEpochCurrent(epoch);
    const timer = setTimeout(() => {
      searchTeamSpace(creds, spaceId, text, refreshCurrentCredentials, { signal: controller.signal }).then(
        (result) => {
          if (current()) answer.set({ query: text, result });
        },
        (err) => {
          if (!current()) return;
          reportSilentError("team.search", err);
          answer.set({ query: "", result: NOTHING, failed: true });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  const rows = () => {
    if (!commandPaletteOpen() || guest()) return [];
    const { scope, text } = asked();
    return teamSearchRows({ scope, query: text.toLowerCase(), answer: answer() });
  };
  const waiting = () => forServer() !== "" && answer().query !== forServer() && !answer().failed;
  const message = () => {
    const { scope, text } = asked();
    if (!text) return scope === "issues" || scope === "people" ? tr(scope === "issues" ? "team.search.typeToFindIssue" : "team.search.typeToFindPeople") : undefined;
    if (answer().failed && forServer()) return tr("team.search.failed");
    return rows().length === 0 && !waiting() ? tr("team.search.empty") : undefined;
  };

  return (
    <PaletteDialog
      open={commandPaletteOpen()}
      query={commandPaletteQuery()}
      placeholder={tr("team.search.placeholder")}
      rows={rows()}
      mark={(text) => markParts(text, asked().text)}
      message={message()}
      busy={waiting()}
      prefixes={[
        { key: ">", label: tr("team.search.footer.commands") },
        { key: "#", label: tr("team.search.footer.issues") },
        { key: "@", label: tr("team.search.footer.people") },
      ]}
      onQuery={(query) => commandPaletteQuery.set(query)}
      onClose={closeCommandPalette}
    />
  );
}
