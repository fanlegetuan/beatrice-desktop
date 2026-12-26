/**
 * [INPUT]:  A digital employee this user may change.
 * [OUTPUT]: Its working folders as the server names them, which one is looked at, and the way in: a ticket that lets
 *           this user read, write and open a terminal there as the employee. Renewed when it runs out.
 * [POS]:    `src/features/team/employees/`, no parts of the interface. Upstream: `employees/EmployeeWorkspaceTab.tsx`,
 *           `main/team/employeeWorkspace.ts`, `main/awb/nodeScope.ts`.
 */
import { signal } from "nsh";
import { tr, trVars } from "../../../i18n";
import { buildSshProjectWorkingDir } from "../../../protocol/awbProfile";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { getAuthEpoch, isAuthEpochCurrent } from "../../../state/authEpoch";
import type { TreeFolder } from "../../../state/filesTreeStore";
import { browseSshRemoteDir } from "../../../transport/nodeM3Client";
import { auditEmployeeWorkspaceEvent, requestEmployeeWorkspaceAccess, type EmployeeWorkspaceAccessTicket } from "../../../transport/teamP1Client";
import type { AwbSessionCredentials } from "../../../transport/types";
import { relativeTime } from "../relativeTime";
import { failure, session } from "./employeeActions";

export type WorkspaceEntry = EmployeeWorkspaceAccessTicket["workspaces"][number];
export type WorkspaceHost = EmployeeWorkspaceAccessTicket["ssh_hosts"][number];
export type WorkspaceGroup = "project" | "host" | "task" | "other";
/** An SSH project has two folders: the one on its machine, and the one its runs use on the server. */
export type WorkspaceSide = "remote" | "scratch";
/** A place as the history of the employee names it. */
export type WorkspacePlace = { workspace: string } | { ssh: { host: string; dir: string } };

export const WORKSPACE_GROUPS: readonly WorkspaceGroup[] = ["project", "host", "task", "other"];
export const hostKey = (id: string): string => `host:${id}`;
export const groupOf = (entry: WorkspaceEntry): WorkspaceGroup => (entry.kind === "project" || entry.kind === "other" ? entry.kind : "task");

/** What it is working on, else the first of the list. */
export function firstSelection(access: Pick<EmployeeWorkspaceAccessTicket, "workspaces" | "ssh_hosts">): string | null {
  const running = access.workspaces.find((entry) => entry.running);
  if (running) return running.name;
  for (const group of WORKSPACE_GROUPS) {
    const found = group === "host" ? access.ssh_hosts[0] && hostKey(access.ssh_hosts[0].id) : access.workspaces.find((entry) => groupOf(entry) === group)?.name;
    if (found) return found;
  }
  return null;
}

export function entryTitle(entry: WorkspaceEntry): string {
  if (entry.kind === "issue") return [entry.identifier, entry.title].filter(Boolean).join(" ") || entry.name;
  if (entry.kind === "goal") return trVars("teamEmployees.workspace.goalTitle", { title: entry.title ?? "" });
  return (entry.kind === "project" && entry.title) || entry.name;
}

/** The line under the title: where a project is, or how a task stands; `warn` when its folder is about to go. */
export function entryDetail(entry: WorkspaceEntry, now = Date.now()): { text: string; warn?: boolean } {
  if (entry.kind === "project") return { text: entry.ssh ? `${entry.ssh.host}:${entry.ssh.dir || "~"}` : tr("teamEmployees.workspace.serverProject") };
  if (entry.kind === "other" || entry.running) return { text: entry.name };
  if (entry.cleanup_at) {
    const when =
      Date.parse(entry.cleanup_at) <= now
        ? tr("teamEmployees.workspace.cleanupSoon")
        : trVars("teamEmployees.workspace.cleanupAt", { when: relativeTime(entry.cleanup_at, now) });
    return { text: `${tr("teamEmployees.workspace.closed")} · ${when}`, warn: true };
  }
  return { text: entry.last_run_at ? trVars("teamEmployees.workspace.idle", { when: relativeTime(entry.last_run_at, now) }) : entry.name };
}

const DEMO: EmployeeWorkspaceAccessTicket = {
  node: { id: "node-emp", url: "https://node.demo.local" },
  token: "demo",
  workspaces: [
    { name: "core", kind: "project", title: "Workspace Core", identifier: null, running: true, last_run_at: null, cleanup_at: null, ssh: null, scratch: true },
    { name: "issue-101", kind: "issue", title: "Fix the login page", identifier: "ENG-101", running: false, last_run_at: null, cleanup_at: null, ssh: null, scratch: true },
  ],
  ssh_hosts: [],
  focus: null,
};

export class EmployeeWorkspace {
  readonly access = signal<EmployeeWorkspaceAccessTicket | null>(null);
  readonly problem = signal<string | null>(null);
  readonly opening = signal(false);
  readonly selected = signal<string | null>(null);
  readonly side = signal<WorkspaceSide>("remote");
  /** The folder of a run that was asked for, inside the selected one. */
  readonly reveal = signal("");
  /** An SSH host opens in the home folder of its account, whose place has to be asked for. */
  private readonly homes = signal<Record<string, { path?: string; error?: string }>>({});
  private readonly epoch = getAuthEpoch();
  private renewal: Promise<AwbSessionCredentials> | null = null;

  private readonly employeeId: string;

  constructor(employeeId: string) {
    this.employeeId = employeeId;
  }

  /** The user's own login with the employee's ticket for the node; none once another account is in. */
  private readonly creds = (): AwbSessionCredentials | null => {
    const { creds } = session();
    const access = this.access();
    return creds && access && isAuthEpochCurrent(this.epoch) ? { ...creds, nodeUrl: access.node.url, nodeAccessToken: access.token } : null;
  };

  /** The server decides anew whether this user may still enter. */
  private readonly refresh = (): Promise<AwbSessionCredentials> => {
    this.renewal ??= this.ask(null)
      .then((access) => {
        this.access.set(access);
        const creds = this.creds();
        if (!creds) throw new Error(tr("teamEmployees.workspace.loadFailed"));
        return creds;
      })
      .finally(() => {
        this.renewal = null;
      });
    return this.renewal;
  };

  private async ask(runId: string | null): Promise<EmployeeWorkspaceAccessTicket> {
    const { mode, creds, refreshToken } = session();
    if (mode === "demo") return DEMO;
    if (!creds) throw new Error(tr("teamEmployees.workspace.loadFailed"));
    return requestEmployeeWorkspaceAccess(creds, this.employeeId, refreshToken, runId);
  }

  /** Reads the list of folders; with a run, goes to the folder it worked in. */
  async open(runId: string | null = null): Promise<void> {
    if (this.opening()) return;
    this.opening.set(true);
    this.problem.set(null);
    try {
      const access = await this.ask(runId);
      if (!isAuthEpochCurrent(this.epoch)) return;
      const known = (key: string | null) => key !== null && (access.workspaces.some((entry) => entry.name === key) || access.ssh_hosts.some((host) => hostKey(host.id) === key));
      const { focus } = access;
      this.access.set(access);
      const next = focus?.workspace ?? (known(this.selected()) ? this.selected() : firstSelection(access));
      if (next !== this.selected() || this.hostProblem()) this.select(next);
      // The path of a run is one on the server, not on the machine of an SSH project.
      if (focus?.path && !access.workspaces.find((entry) => entry.name === focus.workspace)?.ssh) this.reveal.set(focus.path);
    } catch (err) {
      reportSilentError("team.employee.workspace", err);
      this.problem.set(failure(err));
    } finally {
      this.opening.set(false);
    }
  }

  select(key: string | null): void {
    this.selected.set(key);
    this.side.set("remote");
    this.reveal.set("");
    const host = this.host();
    if (host && !this.homes()[host.id]?.path) void this.findHome(host.id);
  }

  readonly entry = (): WorkspaceEntry | null => this.access()?.workspaces.find((entry) => entry.name === this.selected()) ?? null;
  readonly host = (): WorkspaceHost | null => this.access()?.ssh_hosts.find((host) => hostKey(host.id) === this.selected()) ?? null;
  /** Why the home folder of the selected host is not shown. */
  readonly hostProblem = (): string | null => {
    const host = this.host();
    return host ? (this.homes()[host.id]?.error ?? null) : null;
  };

  private async findHome(host: string): Promise<void> {
    const put = (home: { path?: string; error?: string }) => this.homes.update((all) => ({ ...all, [host]: home }));
    put({});
    try {
      const creds = this.creds();
      if (!creds) return;
      const { resolvedPath } = await browseSshRemoteDir(creds, host, "~", this.refresh);
      if (!resolvedPath.startsWith("/")) throw new Error(resolvedPath);
      put({ path: resolvedPath });
    } catch (err) {
      reportSilentError("team.employee.workspaceHome", err);
      put({ error: failure(err) });
    }
  }

  readonly place = (): WorkspacePlace | null => {
    const host = this.host();
    if (host) {
      const dir = this.homes()[host.id]?.path;
      return dir ? { ssh: { host: host.id, dir } } : null;
    }
    const entry = this.entry();
    if (!entry) return null;
    return entry.ssh && (this.side() === "remote" || !entry.scratch) ? { ssh: entry.ssh } : { workspace: entry.name };
  };

  /** The folder looked at, for the file tree, the editor and the terminal. */
  readonly folder = (): TreeFolder | null => {
    const place = this.place();
    if (!place) return null;
    const rootUri = "ssh" in place ? buildSshProjectWorkingDir(place.ssh.host, place.ssh.dir) : `awb://${place.workspace}`;
    const entry = this.entry();
    return {
      id: `employee:${this.employeeId}`,
      rootUri,
      name: entry ? entryTitle(entry) : (this.host()?.id ?? ""),
      access: { creds: this.creds, refresh: this.refresh },
    };
  };

  /** Notes in the employee's history that this user was here; the user is not held up when that fails. */
  record(action: "dir" | "terminal", place: WorkspacePlace): void {
    const { mode, creds, refreshToken } = session();
    if (mode === "real" && creds) void auditEmployeeWorkspaceEvent(creds, this.employeeId, { action, ...place }, refreshToken);
  }
}
