/**
 * [INPUT]:  The runs of the open space that are under way (`spaceActiveRuns`) and its latest 500 of all kinds.
 * [OUTPUT]: `runsAtIssues`: for each issue who works on it, who waits to, and the run it failed with last; `keepRecentRuns` loads the latest runs
 *           while a list of issues is shown, again after each change of a run.
 * [POS]:    `src/state/`. Upstream: `useWorkingRuns`, `useFailedRuns` in `issues/useIssues.ts`.
 */
import { computed, effect, signal, untracked } from "nsh";
import { fetchSpaceRecentRuns } from "../transport/team/issuesApi";
import type { TeamIssueRunItem } from "../transport/types";
import { registerAccountResetHook } from "./app/coreSignals";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "./appStore";
import { reportSilentError } from "./diagnosticsStore";
import { runsByIssue, spaceActiveRuns } from "./teamStore";

export interface IssueRuns {
  working: TeamIssueRunItem[];
  /** Asked for, and not begun. */
  queued: TeamIssueRunItem[];
  /** The last one, if it failed and nothing is under way since. */
  failed: TeamIssueRunItem | null;
}

const NOTHING: IssueRuns = { working: [], queued: [], failed: null };
const UNDER_WAY = new Set(["deferred", "queued", "dispatched", "waiting_local_directory", "running"]);

export function indexRuns(runs: readonly TeamIssueRunItem[]): Map<string, IssueRuns> {
  const byIssue = new Map<string, Map<string, TeamIssueRunItem>>();
  for (const run of runs) {
    if (!run.issue_id) continue;
    const known = byIssue.get(run.issue_id) ?? new Map<string, TeamIssueRunItem>();
    // The first one said is the newest known.
    if (!known.has(run.id)) known.set(run.id, run);
    byIssue.set(run.issue_id, known);
  }
  const index = new Map<string, IssueRuns>();
  for (const [issueId, known] of byIssue) {
    const all = [...known.values()];
    const last = all.reduce((newest, run) => (run.started_at > newest.started_at ? run : newest));
    const entry: IssueRuns = {
      working: all.filter((run) => run.status === "running"),
      queued: all.filter((run) => run.status === "queued" || run.status === "dispatched"),
      failed: last.status === "failed" && !all.some((run) => UNDER_WAY.has(run.status)) ? last : null,
    };
    if (entry.working.length > 0 || entry.queued.length > 0 || entry.failed) index.set(issueId, entry);
  }
  return index;
}

const recent = signal<{ spaceId: string; runs: TeamIssueRunItem[] }>({ spaceId: "", runs: [] });
registerAccountResetHook(() => recent.set({ spaceId: "", runs: [] }));

const index = computed(() => {
  if (connectionMode() !== "real") return indexRuns(Object.values(runsByIssue()).flat());
  const active = spaceActiveRuns().map((run): TeamIssueRunItem => ({ id: run.id, issue_id: run.issue_id ?? "", employee_id: run.employee_id, employee_name: run.employee_name ?? "", status: run.status, started_at: run.started_at ?? "" }));
  const live = new Set(active.map((run) => run.id));
  // One that was under way when these were loaded and is not any more has ended somehow: it says nothing until they are loaded again.
  const settled = recent().spaceId === activeSpaceId() ? recent().runs.filter((run) => !live.has(run.id) && !UNDER_WAY.has(run.status)) : [];
  return indexRuns([...active, ...settled]);
});

export const runsAtIssues = (): ReadonlyMap<string, IssueRuns> => index();
export const runsAtIssue = (issueId: string): IssueRuns => index().get(issueId) ?? NOTHING;

/** For a component that shows issues: lasts as long as it does. */
export function keepRecentRuns(): void {
  let turn = 0;
  effect(() => {
    const [spaceId, creds] = [activeSpaceId(), credentials()];
    void spaceActiveRuns();
    if (connectionMode() !== "real" || !creds || !spaceId) return;
    const mine = ++turn;
    untracked(() =>
      fetchSpaceRecentRuns(creds, spaceId, refreshCurrentCredentials).then(
        (runs) => {
          if (mine === turn && activeSpaceId() === spaceId) recent.set({ spaceId, runs });
        },
        (err) => reportSilentError("team.recentRuns", err),
      ),
    );
    return () => void (turn += 1);
  });
}
