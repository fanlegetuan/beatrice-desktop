/**
 * [INPUT]:  An issue, a project or a goal by its id, of whichever space.
 * [OUTPUT]: `teamRef`: what it is called and how it stands: as the open space has it, else as the server says, which is asked once.
 *           `readTeamRef` asks again, for the card about it. `spaceDirectory`: names in a space, also in one that is not open.
 *           `openTeamRef` goes to its page.
 * [POS]:    `src/state/`, for mentions in texts (`features/team/MentionChip.tsx`, `issueRefs.ts`). Upstream: `issueRefs.ts`
 *           (`teamRefOptions`), `comments/TeamRefChip.tsx`.
 */
import { computed, signal, untracked } from "nsh";
import { teamRequest } from "../transport/team/core";
import { fetchSpaceEmployees } from "../transport/team/employeesChatsApi";
import { fetchSpaceProjects, fetchSpaceSquads } from "../transport/team/orgApi";
import { fetchSpaceMembers, fetchSpaceStatuses } from "../transport/team/spacesApi";
import type { TeamEmployeeDetail, TeamProjectDetail, TeamSpaceMember, TeamSquadDetail, TeamStatusEntry } from "../transport/types";
import { activeSpaceId, connectionMode, credentials, issuesById, refreshCurrentCredentials, registerAccountResetHook } from "./app/coreSignals";
import { switchActiveSpace } from "./app/teamShellActions";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { openTeamPage, openTeamThing } from "./teamPlaces";
import { spaceMembers, spaceStatuses } from "./teamSpaceSettingsStore";
import { spaceEmployees, spaceGoals, spaceIssues, spaceProjects, spaceSquads } from "./teamStore";
import { inMain, inMainShown } from "./windowState";

export type TeamRefKind = "issue" | "project" | "goal";

export interface TeamRef {
  spaceId: string;
  title: string;
  /** Of issues. */
  identifier?: string;
  status: string;
  statusCategory?: string | null;
  statusName?: string;
  priority?: string;
  description?: string;
  /** Who it is given to, who leads or owns it. */
  personType?: string | null;
  personId?: string | null;
  personName?: string;
  projectId?: string | null;
  dueDate?: string | null;
  icon?: string;
  done?: number;
  total?: number;
}

const PATH: Record<TeamRefKind, string> = { issue: "issues", project: "projects", goal: "goals" };
const PAGE = { issue: "issues", project: "projects", goal: "goals" } as const;
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

/** `null`: it is not there, or not for this user. */
const read = signal<ReadonlyMap<string, TeamRef | null>>(new Map());
const reading = new Set<string>();

function refOf(kind: TeamRefKind, raw: Record<string, unknown>): TeamRef {
  const [type, id] = kind === "issue" ? [raw.assignee_type, raw.assignee_id] : kind === "project" ? [raw.lead_type, raw.lead_id] : [raw.owner_type, raw.owner_id];
  return {
    spaceId: String(raw.space_id ?? ""),
    title: String(raw.title ?? ""),
    identifier: text(raw.identifier),
    status: String(raw.status ?? ""),
    statusCategory: text(raw.status_category),
    statusName: text(raw.status_name),
    priority: text(raw.priority),
    description: text(raw.description) ?? "",
    personType: text(type),
    personId: text(id),
    projectId: text(raw.project_id),
    dueDate: text(raw.due_date),
    icon: text(raw.icon),
    done: count(raw.done_count),
    total: count(raw.issue_count) - count(raw.cancelled_count),
  };
}

export function readTeamRef(kind: TeamRefKind, id: string): void {
  const creds = untracked(credentials);
  const key = `${kind}:${id}`;
  if (!creds || untracked(connectionMode) !== "real" || reading.has(key)) return;
  reading.add(key);
  const epoch = getAuthEpoch();
  const keep = (found: TeamRef | null): void => {
    if (isAuthEpochCurrent(epoch)) read.update((all) => new Map(all).set(key, found));
  };
  void teamRequest<Record<string, unknown> | null>(creds, "GET", `/team/v1/${PATH[kind]}/${encodeURIComponent(id)}`, undefined, refreshCurrentCredentials)
    .then(
      (raw) => keep(raw?.id ? refOf(kind, raw) : null),
      (err: unknown) => {
        reportSilentError("team.readRef", err);
        // What was known stays.
        if (!untracked(read).get(key)) keep(null);
      },
    )
    .finally(() => reading.delete(key));
}

const issuesHere = computed(() => new Map(spaceIssues().map((issue) => [issue.id, issue])));

/** As the lists of the open space have it, which follow every change. */
function here(kind: TeamRefKind, id: string): Partial<TeamRef> | null {
  const spaceId = activeSpaceId();
  if (kind === "issue") {
    const issue = issuesById()[id] ?? issuesHere().get(id);
    if (!issue) return null;
    return {
      spaceId: issue.space_id || spaceId,
      title: issue.title,
      identifier: issue.identifier,
      status: issue.status_key ?? "",
      statusCategory: issue.status_category,
      statusName: issue.status_name,
      priority: issue.priority,
      personType: issue.assignee_type ?? null,
      personId: issue.assignee_id ?? null,
      personName: issue.assignee_id ? issue.assignee_name : "",
      projectId: issue.project_id ?? null,
      dueDate: issue.due_date ?? null,
      ...(issue.description ? { description: issue.description } : {}),
    };
  }
  if (kind === "project") {
    const project = spaceProjects().find((other) => other.id === id);
    if (!project) return null;
    return {
      spaceId,
      title: project.name,
      status: project.status,
      description: project.summary,
      personType: project.lead_type ?? null,
      personId: project.lead_id ?? null,
      personName: project.lead_name,
      icon: project.icon,
      done: project.done_count ?? 0,
      total: (project.issue_count ?? 0) - (project.cancelled_count ?? 0),
    };
  }
  const goal = spaceGoals().find((other) => other.id === id);
  if (!goal) return null;
  return { spaceId, title: goal.title, status: goal.status, description: goal.description ?? goal.summary, personType: goal.owner_type ?? null, personId: goal.owner_id ?? null, personName: goal.owner_name, dueDate: goal.due_date ?? null };
}

/** `undefined` until it is known; to be read where something is shown or computed, which then comes again. */
export function teamRef(kind: TeamRefKind, id: string): TeamRef | null | undefined {
  const known = read().get(`${kind}:${id}`);
  const live = here(kind, id);
  if (live) return { title: "", status: "", spaceId: "", ...known, ...live };
  if (known === undefined) readTeamRef(kind, id);
  return known;
}

export interface SpaceDirectory {
  employees: readonly TeamEmployeeDetail[];
  members: readonly TeamSpaceMember[];
  squads: readonly TeamSquadDetail[];
  projects: readonly TeamProjectDetail[];
  statuses: readonly TeamStatusEntry[];
}

const directories = signal<ReadonlyMap<string, SpaceDirectory>>(new Map());

export function spaceDirectory(spaceId: string): SpaceDirectory | undefined {
  if (!spaceId || spaceId === activeSpaceId()) return { employees: spaceEmployees(), members: spaceMembers(), squads: spaceSquads(), projects: spaceProjects(), statuses: spaceStatuses() };
  const known = directories().get(spaceId);
  if (!known) readDirectory(spaceId);
  return known;
}

function readDirectory(spaceId: string): void {
  const creds = untracked(credentials);
  const key = `space:${spaceId}`;
  if (!creds || untracked(connectionMode) !== "real" || reading.has(key)) return;
  // Once: a space whose lists may not be read is not asked for them with every card.
  reading.add(key);
  const epoch = getAuthEpoch();
  const list = <T>(work: Promise<T[]>): Promise<T[]> =>
    work.catch((err: unknown) => {
      reportSilentError("team.readDirectory", err);
      return [];
    });
  void Promise.all([
    list(fetchSpaceEmployees(creds, spaceId, refreshCurrentCredentials)),
    list(fetchSpaceMembers(creds, spaceId, refreshCurrentCredentials)),
    list(fetchSpaceSquads(creds, spaceId, refreshCurrentCredentials)),
    list(fetchSpaceProjects(creds, spaceId, refreshCurrentCredentials)),
    list(fetchSpaceStatuses(creds, spaceId, refreshCurrentCredentials)),
  ]).then(([employees, members, squads, projects, statuses]) => {
    if (isAuthEpochCurrent(epoch)) directories.update((all) => new Map(all).set(spaceId, { employees, members, squads, projects, statuses }));
  });
}

registerAccountResetHook(() => {
  read.set(new Map());
  directories.set(new Map());
  reading.clear();
});

export function openTeamRef(kind: TeamRefKind, id: string): void {
  const spaceId = teamRef(kind, id)?.spaceId;
  if (!spaceId) return;
  if (spaceId === activeSpaceId()) return openTeamThing(kind, id);
  inMainShown(() => openTeamPage(PAGE[kind]));
  void switchActiveSpace(spaceId).then(
    () => activeSpaceId() === spaceId && inMain(() => openTeamThing(kind, id)),
    (err) => reportSilentError("team.openRef", err),
  );
}
