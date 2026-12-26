/**
 * [INPUT]:  An issue whose page is shown.
 * [OUTPUT]: `keepIssueWakeups`: reads its wakeup rules again after each change of one (`wakeupsByIssue`, `issueChildDoneByIssue`);
 *           `changeWakeup`, `changeChildDone`, `newWakeup`: what is done with them, on the server and here. They throw.
 * [POS]:    `src/state/`, for `features/team/IssueWakeupsSection.tsx`. Upstream: `useWakeupActions` in `wakeups/WakeupsSection.tsx`.
 */
import { effect, untracked } from "nsh";
import {
  createIssueWakeup,
  deleteIssueWakeup,
  disableIssueWakeup,
  enableIssueWakeup,
  fetchIssueWakeups,
  saveIssueWakeupInstruction,
  triggerIssueWakeup,
  type CreateIssueWakeupPayload,
} from "../transport/team/issuesApi";
import { fetchIssueChildDoneWakeup, saveIssueChildDoneWakeup, type IssueChildDoneState } from "../transport/teamP2/issuesInboxApi";
import type { AwbSessionCredentials, TeamIssueWakeup } from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { connectionMode, credentials, refreshCurrentCredentials } from "./appStore";
import { orNothing } from "./orNothing";
import { issueChildDoneByIssue } from "./teamP2/issuesInboxP2Store";
import { bumpWakeupsRefreshRev, wakeupsRefreshRev } from "./teamStore";
import { wakeupsByIssue } from "./teamWaveCStore";

const server = (): AwbSessionCredentials | null => (connectionMode() === "real" ? credentials() : null);

const keepRules = (issueId: string, change: (rules: TeamIssueWakeup[]) => TeamIssueWakeup[]): void => wakeupsByIssue.update((all) => ({ ...all, [issueId]: change(all[issueId] ?? []) }));
const keepChildDone = (issueId: string, rule: IssueChildDoneState): void => issueChildDoneByIssue.set({ ...issueChildDoneByIssue(), [issueId]: rule });

async function readWakeups(issueId: string): Promise<void> {
  const creds = server();
  if (!creds) return;
  const owner = captureAccountOwnership(creds);
  const [rules, childDone] = await Promise.all([
    orNothing(fetchIssueWakeups(creds, issueId, refreshCurrentCredentials), "team.issueWakeups"),
    orNothing(fetchIssueChildDoneWakeup(creds, issueId, refreshCurrentCredentials), "team.issueChildDone"),
  ]);
  if (!isAccountOwnershipCurrent(owner)) return;
  if (rules) keepRules(issueId, () => rules);
  if (childDone) keepChildDone(issueId, childDone);
}

/** For the component that shows them. The page has read them already as it opened. */
export function keepIssueWakeups(issueId: () => string): void {
  let seen = untracked(wakeupsRefreshRev);
  effect(() => {
    const now = wakeupsRefreshRev();
    if (now === seen) return;
    seen = now;
    void untracked(() => readWakeups(issueId()));
  });
}

export type WakeupChange =
  | { kind: "off" }
  /** `at`: a new time for a rule whose own is over. `rearm`: once more. */
  | { kind: "on"; at?: string; rearm?: boolean }
  | { kind: "trigger" }
  | { kind: "delete" }
  | { kind: "instruction"; text: string; before: { instruction: string; revision?: number } };

export async function changeWakeup(rule: TeamIssueWakeup, change: WakeupChange): Promise<void> {
  const { id, issue_id: issueId } = rule;
  const creds = server();
  if (!creds) {
    if (change.kind === "delete") keepRules(issueId, (rules) => rules.filter((other) => other.id !== id));
    else if (change.kind !== "trigger") keepRules(issueId, (rules) => rules.map((other) => (other.id !== id ? other : change.kind === "instruction" ? { ...other, instruction: change.text } : { ...other, enabled: change.kind === "on", disabled_at: change.kind === "on" ? null : new Date().toISOString() })));
    return;
  }
  const at = [creds, issueId, id] as const;
  if (change.kind === "off") await disableIssueWakeup(...at, refreshCurrentCredentials);
  else if (change.kind === "on") await enableIssueWakeup(...at, { revision: rule.revision, at: change.at, rearm: change.rearm }, refreshCurrentCredentials);
  else if (change.kind === "trigger") await triggerIssueWakeup(...at, refreshCurrentCredentials);
  else if (change.kind === "delete") await deleteIssueWakeup(...at, refreshCurrentCredentials);
  else await saveIssueWakeupInstruction(...at, change.text, change.before, refreshCurrentCredentials);
  await readWakeups(issueId);
  bumpWakeupsRefreshRev();
}

export async function changeChildDone(issueId: string, change: { enabled: boolean } | { instruction: string }): Promise<void> {
  const creds = server();
  const before = issueChildDoneByIssue()[issueId];
  if (creds) keepChildDone(issueId, await saveIssueChildDoneWakeup(creds, issueId, change, refreshCurrentCredentials));
  else if (before) keepChildDone(issueId, { ...before, ...change });
  bumpWakeupsRefreshRev();
}

export async function newWakeup(issueId: string, payload: CreateIssueWakeupPayload, employeeName: string): Promise<void> {
  const creds = server();
  if (creds) {
    await createIssueWakeup(creds, issueId, payload, refreshCurrentCredentials);
    await readWakeups(issueId);
    bumpWakeupsRefreshRev();
    return;
  }
  const { instruction, employee_id } = payload;
  const timed = payload.kind === undefined ? { kind: "cron", mode: "continuous", cron_expression: payload.schedule } : { kind: payload.kind, mode: payload.mode, next_fire_at: payload.at, cron_expression: payload.cron_expression, interval_seconds: payload.interval_seconds, event_types: payload.event_types, condition: payload.condition };
  keepRules(issueId, (rules) => [...rules, { id: `wk-${Date.now()}`, issue_id: issueId, schedule: "", instruction, enabled: true, employee_id, employee_name: employeeName, ...timed }]);
}
