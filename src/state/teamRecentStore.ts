/**
 * [INPUT]:  The issue, project, digital employee or automation on screen.
 * [OUTPUT]: The last twenty of them, for each team space, the newest first; kept on this computer. The search offers them
 *           before anything is typed.
 * [POS]:    `src/state/`. Upstream: `features/team/search/recent.ts`.
 */
import { Storage, signal } from "nsh";
import { registerAccountResetHook } from "./app/coreSignals";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";

export type RecentItem =
  | { type: "issue"; id: string; identifier: string; title: string; status_category?: string | null }
  | { type: "project"; id: string; title: string }
  | { type: "employee"; id: string; name: string }
  | { type: "autopilot"; id: string; title: string };

const KEPT = 20;
/** By the key in the storage, so that another account sees nothing of them. */
const lists = signal<Record<string, RecentItem[]>>({});
const reading = new Map<string, Promise<void>>();
const keyOf = (spaceId: string): string | null => scopedStorageKey(`team.recent.v1.${spaceId}`);

export const recentTeamItems = (spaceId: string): readonly RecentItem[] => lists()[keyOf(spaceId) ?? ""] ?? [];

/** Reads what was kept; at once when it is known already. */
export function loadRecentTeamItems(spaceId: string): Promise<void> {
  const key = keyOf(spaceId);
  if (!key) return Promise.resolve();
  const known = reading.get(key);
  if (known) return known;
  const read = Storage.getItem(key)
    .then((raw) => {
      const kept: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(kept)) return;
      const old = kept.filter((item): item is RecentItem => Boolean(item && typeof item === "object" && typeof (item as RecentItem).id === "string"));
      // Something may have been opened before the answer came.
      lists.update((all) => ({ ...all, [key]: merge(all[key] ?? [], old) }));
    })
    .catch((err) => reportSilentError("team.recent.read", err));
  reading.set(key, read);
  return read;
}

const same = (a: RecentItem, b: RecentItem) => a.type === b.type && a.id === b.id;
const sameItem = (a: RecentItem, b: RecentItem): boolean => {
  if (a.type !== b.type || a.id !== b.id) return false;
  switch (a.type) {
    case "issue":
      return (
        b.type === "issue" &&
        a.identifier === b.identifier &&
        a.title === b.title &&
        (a.status_category ?? null) === (b.status_category ?? null)
      );
    case "employee":
      return b.type === "employee" && a.name === b.name;
    case "project":
    case "autopilot":
      return (b.type === "project" || b.type === "autopilot") && a.title === b.title;
  }
};
const sameList = (a: readonly RecentItem[], b: readonly RecentItem[] | undefined): boolean => {
  if (!b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!sameItem(a[i]!, b[i]!)) return false;
  }
  return true;
};
const merge = (first: readonly RecentItem[], then: readonly RecentItem[]): RecentItem[] => [...first, ...then.filter((item) => !first.some((other) => same(item, other)))].slice(0, KEPT);

export async function rememberTeamItem(spaceId: string, item: RecentItem): Promise<void> {
  const key = keyOf(spaceId);
  if (!key) return;
  await loadRecentTeamItems(spaceId);
  if (key !== keyOf(spaceId)) return;
  const prev = lists()[key];
  const next = merge([item], prev ?? []);
  if (sameList(next, prev)) return;
  lists.update((all) => ({ ...all, [key]: next }));
  await Storage.setItem(key, JSON.stringify(next)).catch((err) => reportSilentError("team.recent.write", err));
}

export function resetRecentTeamItems(): void {
  lists.set({});
  reading.clear();
}
registerAccountResetHook(resetRecentTeamItems);
