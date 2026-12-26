import { signal } from "nsh";
import type {
  TeamActorEntry,
  TeamLabelEntry,
  TeamProjectEntry,
  TeamSquadEntry,
  TeamStatusEntry,
} from "../transport/types";

export interface SpaceCatalogData {
  members: Record<string, TeamActorEntry>;
  employees: Record<string, TeamActorEntry>;
  /** Archived or deleted: nobody can be chosen from them, but what they wrote still has their name and face. */
  formerEmployees: Record<string, TeamActorEntry>;
  squads: Record<string, TeamSquadEntry>;
  statuses: Record<string, TeamStatusEntry>;
  labels: Record<string, TeamLabelEntry>;
  projects: Record<string, TeamProjectEntry>;
  updatedAt: number;
}

const EMPTY_CATALOG: SpaceCatalogData = {
  members: {},
  employees: {},
  formerEmployees: {},
  squads: {},
  statuses: {},
  labels: {},
  projects: {},
  updatedAt: 0,
};

export const spaceCatalogs = signal<Record<string, SpaceCatalogData>>({});

function indexById<T extends { id: string }>(items: readonly T[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rawUserId = (item as unknown as { user_id?: unknown }).user_id;
    const key =
      typeof item.id === "string" && item.id
        ? item.id
        : typeof rawUserId === "string" && rawUserId
          ? rawUserId
          : "";
    if (key) {
      out[key] = key === item.id ? item : { ...item, id: key };
    }
  }
  return out;
}

export interface SpaceCatalogPayload {
  members: readonly TeamActorEntry[];
  /** Also the archived and deleted ones. */
  employees: readonly TeamActorEntry[];
  squads: readonly TeamSquadEntry[];
  statuses: readonly TeamStatusEntry[];
  labels: readonly TeamLabelEntry[];
  projects: readonly TeamProjectEntry[];
}

/** A part that could not be read is left out: what was known of it stays. */
export function setSpaceCatalog(spaceId: string, payload: Partial<SpaceCatalogPayload>): void {
  const known = spaceCatalogs()[spaceId] ?? EMPTY_CATALOG;
  const part = <K extends "members" | "squads" | "statuses" | "labels" | "projects">(key: K): SpaceCatalogData[K] =>
    (payload[key] ? indexById<{ id: string }>(payload[key]) : known[key]) as SpaceCatalogData[K];
  spaceCatalogs.set({
    ...spaceCatalogs(),
    [spaceId]: {
      members: part("members"),
      employees: payload.employees ? indexById(payload.employees.filter((employee) => !employee.former)) : known.employees,
      formerEmployees: payload.employees ? indexById(payload.employees.filter((employee) => employee.former)) : known.formerEmployees,
      squads: part("squads"),
      statuses: part("statuses"),
      labels: part("labels"),
      projects: part("projects"),
      updatedAt: Date.now(),
    },
  });
}

export function getSpaceCatalog(spaceId?: string | null): SpaceCatalogData {
  if (!spaceId) return EMPTY_CATALOG;
  return spaceCatalogs()[spaceId] ?? EMPTY_CATALOG;
}

/** Also one that is archived or deleted. */
export function employeeById(spaceId: string | undefined | null, id: string | undefined | null): TeamActorEntry | undefined {
  if (!id) return undefined;
  const { employees, formerEmployees } = getSpaceCatalog(spaceId);
  return employees[id] ?? formerEmployees[id];
}

export function resolveActorAvatar(
  spaceId: string | undefined | null,
  actorType: "member" | "employee" | "squad" | "system" | undefined,
  actorId?: string | null,
): string | null {
  if (!actorId) return null;
  const catalog = getSpaceCatalog(spaceId);
  if (actorType === "employee") {
    return employeeById(spaceId, actorId)?.avatar_url ?? null;
  }
  if (actorType === "member") {
    return catalog.members[actorId]?.avatar_url ?? null;
  }
  return null;
}

/**
 * ADR-0030: Resolve display name by actor ID from space dictionary first;
 * fall back to payload snapshot only when actor is absent (deleted/external).
 */
export function resolveActorName(
  spaceId: string | undefined | null,
  actorType: "member" | "employee" | "squad" | "system" | undefined,
  actorId?: string | null,
  fallbackSnapshot?: string | null,
): string {
  const catalog = getSpaceCatalog(spaceId);
  if (actorId) {
    if (actorType === "employee") {
      const emp = employeeById(spaceId, actorId);
      if (emp) return emp.display_name || emp.name;
    } else if (actorType === "squad") {
      const sq = catalog.squads[actorId];
      if (sq) return sq.name;
    } else if (actorType === "member") {
      const mem = catalog.members[actorId];
      if (mem) return mem.display_name || mem.name;
    } else {
      const emp = employeeById(spaceId, actorId);
      if (emp) return emp.display_name || emp.name;
      const mem = catalog.members[actorId];
      if (mem) return mem.display_name || mem.name;
      const sq = catalog.squads[actorId];
      if (sq) return sq.name;
    }
  }
  // Rows without a name are read as "Unassigned", also those that have someone.
  if (fallbackSnapshot && fallbackSnapshot.trim() && !(actorId && fallbackSnapshot === "Unassigned")) return fallbackSnapshot.trim();
  if (actorType === "system") return "System";
  return actorId || "Member";
}

const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearDisplayRefreshTimers(): void {
  for (const t of refreshTimers.values()) clearTimeout(t);
  refreshTimers.clear();
}

export function resetSpaceCatalogs(): void {
  clearDisplayRefreshTimers();
  spaceCatalogs.set({});
}
