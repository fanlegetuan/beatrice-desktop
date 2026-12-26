/**
 * [INPUT]:  Account namespace (`scopedStorageKey`), `SoloWorkspaceItem` metadata.
 * [OUTPUT]: Account-scoped Solo project appearance (custom display alias <= 80 chars + icon from
 *           `default | code | book | rocket | chart | database | briefcase`) and pinned project IDs,
 *           matching Electron 2.2.1 `project_aliases` + `pinnedProjectEntryId` (`B11`).
 * [POS]:    Solo project sidebar preferences store (`src/state/projectPrefsStore.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Storage, signal } from "nsh";
import type { IconName } from "../components/Icon";
import type { SoloWorkspaceItem } from "../transport/types";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";

const PROJECT_PREFS_STORAGE_SUFFIX = "solo.projectPrefs.v1";

export const MAX_PROJECT_ALIAS_LENGTH = 80;

export const PROJECT_ICON_OPTIONS = [
  "default",
  "code",
  "book",
  "rocket",
  "chart",
  "database",
  "briefcase",
] as const;

export type ProjectIconKey = (typeof PROJECT_ICON_OPTIONS)[number];

export interface ProjectAppearancePref {
  alias?: string;
  icon?: ProjectIconKey;
}

interface ProjectPrefsSnapshot {
  appearances: Record<string, ProjectAppearancePref>;
  pinnedIds: string[];
}

export const projectAppearanceById = signal<Record<string, ProjectAppearancePref>>({});
export const pinnedWorkspaceIds = signal<string[]>([]);

let projectPrefsGen = 0;

function persistProjectPrefs(): void {
  const key = scopedStorageKey(PROJECT_PREFS_STORAGE_SUFFIX);
  if (!key) return;
  const payload: ProjectPrefsSnapshot = {
    appearances: projectAppearanceById(),
    pinnedIds: pinnedWorkspaceIds(),
  };
  void Storage.setItem(key, JSON.stringify(payload)).catch((err) =>
    reportSilentError("state.projectPrefsStore.persist", err),
  );
}

export function resetProjectPrefsState(): void {
  projectPrefsGen += 1;
  projectAppearanceById.set({});
  pinnedWorkspaceIds.set([]);
}

export async function hydrateProjectPrefsForAccount(owner: string): Promise<void> {
  resetProjectPrefsState();
  const gen = projectPrefsGen;
  const key = scopedStorageKey(PROJECT_PREFS_STORAGE_SUFFIX, owner);
  if (!key) return;
  try {
    const raw = await Storage.getItem(key);
    if (gen !== projectPrefsGen || !raw) return;
    const parsed = JSON.parse(raw) as Partial<ProjectPrefsSnapshot>;
    if (parsed.appearances && typeof parsed.appearances === "object" && !Array.isArray(parsed.appearances)) {
      const clean: Record<string, ProjectAppearancePref> = {};
      for (const [k, v] of Object.entries(parsed.appearances)) {
        if (!v || typeof v !== "object" || k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const alias = typeof v.alias === "string" ? v.alias.trim().slice(0, MAX_PROJECT_ALIAS_LENGTH) : undefined;
        const icon =
          typeof v.icon === "string" && (PROJECT_ICON_OPTIONS as readonly string[]).includes(v.icon)
            ? (v.icon as ProjectIconKey)
            : undefined;
        if (alias || (icon && icon !== "default")) {
          clean[k] = { ...(alias ? { alias } : {}), ...(icon && icon !== "default" ? { icon } : {}) };
        }
      }
      projectAppearanceById.set(clean);
    }
    if (Array.isArray(parsed.pinnedIds)) {
      pinnedWorkspaceIds.set(
        parsed.pinnedIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim())),
      );
    }
  } catch {
    // Ignore corrupt storage
  }
}

export function setProjectAppearance(
  workspaceId: string,
  patch: { alias?: string; icon?: ProjectIconKey },
): void {
  if (!workspaceId) return;
  const cur = projectAppearanceById()[workspaceId] ?? {};
  const nextAlias =
    patch.alias !== undefined ? patch.alias.trim().slice(0, MAX_PROJECT_ALIAS_LENGTH) : cur.alias;
  const nextIcon = patch.icon !== undefined ? patch.icon : cur.icon;
  const nextMap = { ...projectAppearanceById() };
  if (!nextAlias && (!nextIcon || nextIcon === "default")) {
    delete nextMap[workspaceId];
  } else {
    nextMap[workspaceId] = {
      ...(nextAlias ? { alias: nextAlias } : {}),
      ...(nextIcon && nextIcon !== "default" ? { icon: nextIcon } : {}),
    };
  }
  projectAppearanceById.set(nextMap);
  persistProjectPrefs();
}

export function togglePinWorkspace(workspaceId: string): boolean {
  if (!workspaceId) return false;
  const list = pinnedWorkspaceIds();
  const pinned = list.includes(workspaceId);
  pinnedWorkspaceIds.set(pinned ? list.filter((id) => id !== workspaceId) : [workspaceId, ...list]);
  persistProjectPrefs();
  return !pinned;
}

export function isWorkspacePinned(workspaceId: string): boolean {
  return pinnedWorkspaceIds().includes(workspaceId);
}

export function removeProjectPrefs(workspaceId: string): void {
  if (!workspaceId) return;
  const cur = projectAppearanceById();
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(cur, workspaceId)) {
    const next = { ...cur };
    delete next[workspaceId];
    projectAppearanceById.set(next);
    changed = true;
  }
  if (pinnedWorkspaceIds().includes(workspaceId)) {
    pinnedWorkspaceIds.set(pinnedWorkspaceIds().filter((id) => id !== workspaceId));
    changed = true;
  }
  if (changed) persistProjectPrefs();
}

export function getProjectDisplayName(ws: Pick<SoloWorkspaceItem, "id" | "name">): string {
  const alias = projectAppearanceById()[ws.id]?.alias?.trim();
  return alias || ws.name;
}

const PROJECT_SYMBOLS: Record<ProjectIconKey, IconName> = {
  default: "folder",
  code: "code",
  book: "book-open",
  rocket: "rocket",
  chart: "chart-column",
  database: "database",
  briefcase: "briefcase",
};

/** Upstream: `SoloProjectIcon` (`cc-agent/ProjectAppearance.tsx`). */
export const projectSymbol = (icon: ProjectIconKey | undefined): IconName => PROJECT_SYMBOLS[icon ?? "default"];

export function resolveProjectIconName(
  ws: Pick<SoloWorkspaceItem, "id" | "kind" | "rootUri">,
  collapsed: boolean,
  hasChildren: boolean,
): IconName {
  if (ws.rootUri === "awb://default") return "messages-square";
  const custom = projectAppearanceById()[ws.id]?.icon;
  if (custom && custom !== "default") return projectSymbol(custom);
  if (ws.kind === "ssh") return "cloud";
  return collapsed || !hasChildren ? "folder" : "folder-open";
}
