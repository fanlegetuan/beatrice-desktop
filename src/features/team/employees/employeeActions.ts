/**
 * [INPUT]:  A digital employee and something to do with it.
 * [OUTPUT]: The question asked before, the action on the server, and a word when it is done or failed.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeBits.tsx` (`useEmployeeActions`).
 */
import { requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import {
  archiveEmployeeInSpace,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
  restoreEmployeeInSpace,
} from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { deleteEmployee, employeeDiskBytes, stopEmployeeRuns, type Session } from "../../../state/employeePageStore";
import { runsByIssue, spaceActiveRuns } from "../../../state/teamStore";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { workloadOf } from "../employeesChatModel";
import { formatBytes } from "../orgPagesModel";
import { nameOf } from "./employeeDraft";
import type { Workload } from "./runModel";
import { codeOf } from "../../../utils/errors";

export const session = () => ({ mode: connectionMode(), creds: credentials(), refreshToken: refreshCurrentCredentials }) satisfies Session;

/** The text for a code of the server, else `otherwise`. */
export function employeeError(code: unknown, otherwise: string = tr("teamEmployees.errors.generic")): string {
  if (typeof code !== "string") return otherwise;
  const key = `teamEmployees.errors.${code}`;
  const text = tr(key);
  return text.endsWith(key) ? otherwise : text;
}

export const failure = (err: unknown): string => employeeError(codeOf(err), err instanceof Error ? err.message : undefined);

/** Runs `action`; says `done`, or why it failed. */
export async function tell(scope: string, action: () => Promise<unknown>, done?: string): Promise<boolean> {
  try {
    await action();
    if (done) showToast({ title: done, tone: "success" });
    return true;
  } catch (err) {
    reportSilentError(`team.employee.${scope}`, err);
    showToast({ title: failure(err), tone: "error" });
    return false;
  }
}

/** All runs under way that are known. */
export function activeRuns(): Array<{ employee_id?: string; status: string }> {
  const known = new Set(spaceActiveRuns().map((run) => run.id));
  return [...spaceActiveRuns(), ...Object.values(runsByIssue()).flat().filter((run) => !known.has(run.id))];
}
export const workload = (employeeId: string): Workload => workloadOf(activeRuns(), employeeId);

export async function archive(employee: TeamEmployeeDetail): Promise<void> {
  const yes = await requestConfirm({
    testID: "confirm-dialog",
    title: trVars("teamEmployees.actions.archiveConfirmTitle", { name: nameOf(employee) }),
    description: tr("teamEmployees.actions.archiveConfirmBody"),
    confirmLabel: tr("teamEmployees.actions.archive"),
    destructive: true,
  });
  if (yes) await tell("archive", () => archiveEmployeeInSpace(employee.id), tr("teamEmployees.actions.archived"));
}

export const restore = (employee: TeamEmployeeDetail): Promise<boolean> =>
  tell("restore", () => restoreEmployeeInSpace(employee.id), tr("teamEmployees.actions.restored"));

export async function stopAll(employee: TeamEmployeeDetail): Promise<void> {
  const { running, queued } = workload(employee.id);
  const counts = [
    running > 0 ? trVars("teamEmployees.actions.stopAllRunning", { count: running }) : "",
    queued > 0 ? trVars("teamEmployees.actions.stopAllQueued", { count: queued }) : "",
  ].filter(Boolean);
  const yes = await requestConfirm({
    testID: "confirm-dialog",
    title: trVars("teamEmployees.actions.stopAllConfirmTitle", { name: nameOf(employee) }),
    description: [
      trVars("teamEmployees.actions.stopAllConfirmBody", { summary: counts.join(tr("teamEmployees.actions.stopAllJoiner")) }),
      running > 0 ? tr("teamEmployees.actions.stopAllRunningNote") : "",
      tr("teamEmployees.actions.stopAllIrreversible"),
    ].join(""),
    confirmLabel: tr("teamEmployees.actions.stopAll"),
    cancelLabel: tr("teamEmployees.actions.stopAllKeep"),
    destructive: true,
  });
  if (!yes) return;
  await tell("stopAll", async () => {
    const stopped = await stopEmployeeRuns(session(), employee.id);
    showToast({
      title: stopped ? trVars("teamEmployees.actions.stoppedAll", { count: stopped }) : tr("teamEmployees.actions.nothingToStop"),
      tone: "success",
    });
  });
}

/** Everything the server keeps for it goes too; the question says how much that is when it is known. */
export async function remove(employee: TeamEmployeeDetail): Promise<void> {
  const bytes = await employeeDiskBytes(session(), employee.id);
  const yes = await requestConfirm({
    testID: "confirm-dialog",
    title: trVars("teamEmployees.actions.deleteConfirmTitle", { name: nameOf(employee) }),
    description: [
      tr("teamEmployees.actions.deleteConfirmBody"),
      bytes === null ? "" : trVars("teamEmployees.actions.deleteFrees", { size: formatBytes(bytes) }),
    ].join(" ").trim(),
    confirmLabel: tr("teamEmployees.actions.delete"),
    destructive: true,
  });
  if (!yes) return;
  try {
    await deleteEmployee(session(), employee.id);
    showToast({ title: tr("teamEmployees.actions.deleted"), tone: "success" });
  } catch (err) {
    reportSilentError("team.employee.delete", err);
    const key = `teamEmployees.actions.deleteErrors.${codeOf(err)}`;
    const text = tr(key);
    showToast({ title: text.endsWith(key) ? failure(err) : text, tone: "error" });
  }
}
