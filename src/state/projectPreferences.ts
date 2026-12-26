/**
 * [INPUT]:  How the user looks at the projects of a space.
 * [OUTPUT]: `loadProjectPreferences`: as it was left, on whichever computer; `changeProjectListView`: here at once, then on the server.
 *           Until the server has answered nothing is written there: what it keeps would be lost.
 * [POS]:    `src/state/`, for `TeamProjectsView.tsx`. Upstream: `pages/ProjectsPage.tsx` (`projects/preferences`).
 */
import { showToast } from "../utils/toast";
import { DEFAULT_PROJECT_LIST_VIEW, getProjectListView, saveProjectListView, type ProjectListViewPrefs } from "./models/orgPagesModel";
import { fetchProjectPreferences, putProjectPreferences } from "../transport/teamP2/employeesProjectsApi";
import { messageOf } from "../utils/errors";
import { connectionMode, credentials, refreshCurrentCredentials, registerAccountResetHook } from "./app/coreSignals";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";

const answered = new Set<string>();
/** Changes on their way, one after the other: the last one stays. */
const saving = new Map<string, Promise<void>>();
let changes = 0;

registerAccountResetHook(() => {
  answered.clear();
  saving.clear();
});

/** Names of an earlier version are kept on the server. */
export function readProjectPreferences(raw: Record<string, unknown>): ProjectListViewPrefs {
  const renamed = (value: unknown) => (value === "created" ? "created_at" : value);
  const { filters } = raw;
  return {
    ...DEFAULT_PROJECT_LIST_VIEW,
    ...raw,
    sort: renamed(raw.sort),
    mode: raw.mode === "cards" ? "board" : raw.mode,
    group: raw.group === "folder" ? "none" : raw.group,
    hidden: Array.isArray(raw.hidden) ? raw.hidden.map(renamed) : DEFAULT_PROJECT_LIST_VIEW.hidden,
    filters: filters && typeof filters === "object" ? filters : {},
  } as ProjectListViewPrefs;
}

export async function loadProjectPreferences(spaceId: string): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds || !spaceId) return;
  const epoch = getAuthEpoch();
  const before = changes;
  try {
    const raw = await fetchProjectPreferences(creds, spaceId, refreshCurrentCredentials);
    if (!isAuthEpochCurrent(epoch)) return;
    answered.add(spaceId);
    // What the user changed meanwhile is newer.
    if (raw && changes === before && !saving.has(spaceId)) await saveProjectListView(spaceId, readProjectPreferences(raw));
  } catch (err) {
    reportSilentError("team.projectPreferences.load", err);
  }
}

export function changeProjectListView(spaceId: string, patch: Partial<ProjectListViewPrefs>): void {
  changes += 1;
  const view = { ...getProjectListView(spaceId), ...patch };
  void saveProjectListView(spaceId, view);
  const creds = credentials();
  if (connectionMode() !== "real" || !creds || !answered.has(spaceId)) return;
  const epoch = getAuthEpoch();
  const { sort, dir, hidden, mode, group, filters } = view;
  const save = (saving.get(spaceId) ?? Promise.resolve())
    .then(async () => {
      if (isAuthEpochCurrent(epoch)) await putProjectPreferences(creds, spaceId, { sort, dir, hidden, mode, group, filters }, refreshCurrentCredentials);
    })
    .catch((err) => {
      showToast({ title: messageOf(err), tone: "error" });
    })
    .finally(() => {
      if (saving.get(spaceId) === save) saving.delete(spaceId);
    });
  saving.set(spaceId, save);
}
