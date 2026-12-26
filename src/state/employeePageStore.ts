/**
 * [INPUT]:  Which digital employee is open and what the server says about it.
 * [OUTPUT]: Whether the page of an employee or the one for a new employee fills the window, and which part of it was asked for;
 *           the employee's runs, usage, history and own MCP servers; everything its menu does on the server.
 * [POS]:    `src/state/`. The pages are in `src/features/team/employees/`; `selectedEmployeeId` names the open employee.
 */
import { signal } from "nsh";
import type { EmployeeDetailTab, EmployeeListScope } from "./models/employeesChatModel";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { fetchEmployeeLocalMcpServers, parseEmployeeDetail } from "../transport/team/employeesChatsApi";
import {
  cancelEmployeeTasks,
  deleteTeamEmployee,
  fetchEmployeeDetailById,
  fetchEmployeeDiskUsage,
  fetchEmployeeRevisions,
  fetchEmployeeUsage,
  transferEmployeeOwnership,
} from "../transport/teamP2/employeesProjectsApi";
import { fetchSpaceRuns } from "../transport/teamP2/issuesInboxApi";
import type { SpaceUsageTotalsFields } from "../transport/teamP1Client";
import type { AwbSessionCredentials, ConnectionMode } from "../transport/types";
import { captureAccountOwnership, isAccountOwnershipCurrent } from "./authEpoch";
import { selectedEmployeeId } from "./teamSpaceSettingsStore";
import { runsByIssue, spaceEmployees } from "./teamStore";
import { messageOf } from "../utils/errors";

/** What every action here wants to know. */
export interface Session {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  refreshToken?: RefreshTokenFn;
}

export const employeeCreatePageOpen = signal(false);
/** The new employee starts as a copy of this one. */
export const employeeToCopy = signal<string | null>(null);
/** The new employee joins this squad, and its page is shown again afterwards. */
export const squadOfNewEmployee = signal<string | null>(null);
/** The part of the page that is shown first; taken when the page opens. */
export const requestedEmployeeTab = signal<EmployeeDetailTab | null>(null);

/** The run whose folder the workspace is to show; taken when that part opens. */
export const requestedWorkspaceRun = signal<string | null>(null);
/** Saves the open file of the workspace, while there is one on screen. */
export const saveShownFile: { run: (() => void) | null } = { run: null };

/** To the folder a run worked in. */
export function openRunWorkspace(employeeId: string, runId: string): void {
  requestedWorkspaceRun.set(runId);
  openEmployee(employeeId, "workspace");
}

export function openEmployee(employeeId: string, tab: EmployeeDetailTab | null = null): void {
  employeeCreatePageOpen.set(false);
  if (tab !== "workspace") requestedWorkspaceRun.set(null);
  requestedEmployeeTab.set(tab);
  selectedEmployeeId.set(employeeId);
}

export function openNewEmployee(copyOf: string | null = null, squadId: string | null = null): void {
  squadOfNewEmployee.set(squadId);
  employeeToCopy.set(copyOf);
  employeeCreatePageOpen.set(true);
}

/** Which employees the list shows; kept while one of them is open. */
export const employeeListScope = signal<EmployeeListScope>("mine");

/** The list as the side bar opens it. */
export function openEmployeeList(): void {
  employeeListScope.set("mine");
  closeEmployeePages();
}

/** Back to the list. */
export function closeEmployeePages(): void {
  employeeCreatePageOpen.set(false);
  employeeToCopy.set(null);
  squadOfNewEmployee.set(null);
  selectedEmployeeId.set(null);
}

export const employeePageOpen = (): boolean => employeeCreatePageOpen() || Boolean(selectedEmployeeId());

export interface EmployeeUsage {
  totals: SpaceUsageTotalsFields;
  daily: Array<{ date: string; run_count: number }>;
}

/** Raw rows of the server; `runModel.ts` reads them. */
export const employeeRunsById = signal<Record<string, Array<Record<string, unknown>>>>({});
/** By `<employee>:<days>`; `"failed"` when it could not be read. */
export const employeeUsageBy = signal<Record<string, EmployeeUsage | "failed">>({});
/** The newest first; `next` asks for older ones. */
export interface EmployeeHistory {
  rows: Array<Record<string, unknown>>;
  next: string | null;
}
export const employeeRevisionsById = signal<Record<string, EmployeeHistory>>({});
export const employeeLocalMcpById = signal<Record<string, Array<{ name: string; transport: string; enabled: boolean }> | "failed">>({});
/** Instructions that were changed but not saved, so that leaving the page by the side bar loses nothing. */
export const unsavedInstructions = new Map<string, string>();

export function resetEmployeePages(): void {
  openEmployeeList();
  requestedEmployeeTab.set(null);
  requestedWorkspaceRun.set(null);
  employeeRunsById.set({});
  employeeUsageBy.set({});
  employeeRevisionsById.set({});
  employeeLocalMcpById.set({});
  unsavedInstructions.clear();
}

/** Asks the server and gives the answer to `take`, unless the account changed meanwhile. */
async function read<T>(session: Session, ask: (creds: AwbSessionCredentials) => Promise<T>, take: (answer: T) => void): Promise<void> {
  if (session.mode !== "real" || !session.creds) return;
  const owner = captureAccountOwnership(session.creds);
  const answer = await ask(session.creds);
  if (isAccountOwnershipCurrent(owner)) take(answer);
}

/** Reads the employee anew. `"missing"` and `"forbidden"` also hold when it is still in the list. */
export async function loadEmployee(session: Session, employeeId: string): Promise<"ok" | "missing" | "forbidden" | { error: string }> {
  try {
    await read(
      session,
      (creds) => fetchEmployeeDetailById(creds, employeeId, session.refreshToken),
      (raw) => {
        const fresh = parseEmployeeDetail({ ...raw, id: raw.id ?? employeeId });
        spaceEmployees.update((list) =>
          list.some((other) => other.id === employeeId) ? list.map((other) => (other.id === employeeId ? { ...other, ...fresh } : other)) : [...list, fresh],
        );
      },
    );
    return "ok";
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) return "missing";
    if (status === 403) return "forbidden";
    return { error: messageOf(err) };
  }
}

/** The latest hundred, private chats of this user included. */
export async function loadEmployeeRuns(session: Session, spaceId: string, employeeId: string): Promise<void> {
  if (session.mode === "demo") {
    const rows = Object.entries(runsByIssue()).flatMap(([issueId, runs]) =>
      runs.filter((run) => run.employee_id === employeeId).map((run) => ({ ...run, issue_id: issueId }) as Record<string, unknown>),
    );
    employeeRunsById.update((all) => ({ ...all, [employeeId]: rows }));
    return;
  }
  await read(
    session,
    (creds) => fetchSpaceRuns(creds, spaceId, { employeeId, includeChats: true, limit: 100 }, session.refreshToken),
    (rows) => employeeRunsById.update((all) => ({ ...all, [employeeId]: rows })),
  );
}

export async function loadEmployeeUsage(session: Session, employeeId: string, days: number): Promise<void> {
  const key = `${employeeId}:${days}`;
  const put = (usage: EmployeeUsage | "failed") => employeeUsageBy.update((all) => ({ ...all, [key]: usage }));
  if (session.mode === "demo") {
    put({ totals: { run_count: 0, input_tokens: 0, output_tokens: 0 }, daily: [] });
    return;
  }
  try {
    await read(
      session,
      (creds) => fetchEmployeeUsage(creds, employeeId, days, session.refreshToken),
      (usage) => put({ totals: usage.totals ?? { run_count: 0, input_tokens: 0, output_tokens: 0 }, daily: usage.daily ?? [] }),
    );
  } catch (err) {
    if (!employeeUsageBy()[key]) put("failed");
    throw err;
  }
}

/** Reads as much of the history as was on screen, one page at first; with `more`, the page after it. */
export async function loadEmployeeRevisions(session: Session, employeeId: string, more = false): Promise<void> {
  const shown = employeeRevisionsById()[employeeId];
  const put = (history: EmployeeHistory) => employeeRevisionsById.update((all) => ({ ...all, [employeeId]: history }));
  if (session.mode === "demo") {
    put(shown ?? { rows: [], next: null });
    return;
  }
  if (more && !shown?.next) return;
  await read(
    session,
    async (creds): Promise<EmployeeHistory> => {
      if (more) {
        const page = await fetchEmployeeRevisions(creds, employeeId, session.refreshToken, shown!.next);
        const known = new Set(shown!.rows.map((row) => row.id));
        return { rows: [...shown!.rows, ...page.rows.filter((row) => !known.has(row.id))], next: page.next };
      }
      const all = await fetchEmployeeRevisions(creds, employeeId, session.refreshToken);
      while (all.next && all.rows.length < (shown?.rows.length ?? 0)) {
        const page = await fetchEmployeeRevisions(creds, employeeId, session.refreshToken, all.next);
        all.rows.push(...page.rows);
        all.next = page.next;
      }
      return all;
    },
    (history) => {
      // A slower answer must not take away what was read meanwhile.
      if (!more || employeeRevisionsById()[employeeId] === shown) put(history);
    },
  );
}

export async function loadEmployeeLocalMcp(session: Session, employeeId: string): Promise<void> {
  if (session.mode === "demo") return;
  try {
    await read(
      session,
      (creds) => fetchEmployeeLocalMcpServers(creds, employeeId, session.refreshToken),
      (rows) => employeeLocalMcpById.update((all) => ({ ...all, [employeeId]: rows })),
    );
  } catch (err) {
    employeeLocalMcpById.update((all) => ({ ...all, [employeeId]: "failed" }));
    throw err;
  }
}

/** How many were stopped. */
export async function stopEmployeeRuns(session: Session, employeeId: string): Promise<number> {
  if (session.mode !== "real" || !session.creds) return 0;
  return (await cancelEmployeeTasks(session.creds, employeeId, session.refreshToken)).cancelled;
}

/** What the server keeps for it on its disk; `null` when that is not known. */
export async function employeeDiskBytes(session: Session, employeeId: string): Promise<number | null> {
  if (session.mode !== "real" || !session.creds) return null;
  return fetchEmployeeDiskUsage(session.creds, employeeId, session.refreshToken).then(
    ({ bytes }) => bytes,
    () => null,
  );
}

export async function deleteEmployee(session: Session, employeeId: string): Promise<void> {
  if (session.mode === "real" && session.creds) await deleteTeamEmployee(session.creds, employeeId, session.refreshToken);
  if (selectedEmployeeId() === employeeId) selectedEmployeeId.set(null);
  spaceEmployees.update((list) => list.filter((other) => other.id !== employeeId));
}

/** Only the owner changes: its workspace, memory and credentials stay. */
export async function transferEmployee(session: Session, employeeId: string, ownerId: string, ownerName: string): Promise<void> {
  if (session.mode === "demo") {
    spaceEmployees.update((list) => list.map((other) => (other.id === employeeId ? { ...other, owner_id: ownerId, owner_name: ownerName, is_owner: false } : other)));
    return;
  }
  await read(
    session,
    (creds) => transferEmployeeOwnership(creds, employeeId, ownerId, session.refreshToken),
    (raw) => {
      const fresh = parseEmployeeDetail({ ...raw, id: raw.id ?? employeeId });
      spaceEmployees.update((list) => list.map((other) => (other.id === employeeId ? { ...other, ...fresh } : other)));
    },
  );
}
