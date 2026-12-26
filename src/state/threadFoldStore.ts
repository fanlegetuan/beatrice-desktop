/**
 * [INPUT]:  Presses on the arrow of a discussion under an issue, and the search's commands for all of them.
 * [OUTPUT]: Which discussions are folded to one line, kept on this computer, and which settled ones show all their replies, for
 *           as long as the issue is open.
 * [POS]:    `src/state/`. Upstream: `issues/detail/threadFold.ts`.
 */
import { Storage, signal, untracked } from "nsh";
import { registerAccountResetHook } from "./app/coreSignals";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";

type ByIssue = Readonly<Record<string, readonly string[]>>;
type SettledByIssue = Readonly<Record<string, { epoch: number; ids: readonly string[] }>>;

const foldedRoots = signal<ByIssue>({});
const openedSettled = signal<SettledByIssue>({});
/** The discussions of the issues on screen. */
let roots: Record<string, { all: readonly string[]; settled: readonly string[]; epoch: number }> = {};
let settledEpochSeq = 0;
let read: string | null = null;

const storageKey = (): string | null => scopedStorageKey("team.threadFold.v1");
const withOf = (all: ByIssue, issueId: string, ids: readonly string[]): ByIssue => {
  const { [issueId]: _before, ...rest } = all;
  return ids.length > 0 ? { ...rest, [issueId]: ids } : rest;
};
const withSettledOf = (all: SettledByIssue, issueId: string, epoch: number, ids: readonly string[]): SettledByIssue => {
  const { [issueId]: _before, ...rest } = all;
  return ids.length > 0 ? { ...rest, [issueId]: { epoch, ids } } : rest;
};
const turned = (ids: readonly string[], id: string): string[] => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]);

async function readFolds(): Promise<void> {
  const key = storageKey();
  if (!key || key === read) return;
  read = key;
  try {
    const kept: unknown = JSON.parse((await Storage.getItem(key)) ?? "{}");
    if (key !== storageKey() || !kept || typeof kept !== "object" || Array.isArray(kept)) return;
    foldedRoots.update((now) => ({ ...(kept as ByIssue), ...now }));
  } catch (err) {
    reportSilentError("team.threadFold.read", err);
  }
}

function setFolded(issueId: string, ids: readonly string[]): void {
  foldedRoots.update((all) => withOf(all, issueId, ids));
  const key = storageKey();
  if (key) void Storage.setItem(key, JSON.stringify(foldedRoots())).catch((err) => reportSilentError("team.threadFold.write", err));
}

export const isThreadFolded = (issueId: string, rootId: string): boolean => foldedRoots()[issueId]?.includes(rootId) ?? false;
export const isSettledOpen = (issueId: string, rootId: string): boolean => {
  const active = roots[issueId];
  const entry = openedSettled()[issueId];
  if (!entry) return false;
  if (active && entry.epoch !== active.epoch) return false;
  if (!active && entry.epoch > 0) return false;
  return entry.ids.includes(rootId);
};
export const toggleThread = (issueId: string, rootId: string): void => setFolded(issueId, turned(foldedRoots()[issueId] ?? [], rootId));
export const toggleSettled = (issueId: string, rootId: string): void =>
  openedSettled.update((all) => {
    const epoch = roots[issueId]?.epoch ?? 0;
    const prev = all[issueId]?.epoch === epoch ? all[issueId]!.ids : [];
    return withSettledOf(all, issueId, epoch, turned(prev, rootId));
  });

/** For somebody who comes for one of its comments. */
export function showThread(issueId: string, rootId: string): void {
  if (untracked(() => isThreadFolded(issueId, rootId))) toggleThread(issueId, rootId);
  if (!untracked(() => isSettledOpen(issueId, rootId))) toggleSettled(issueId, rootId);
}

/** Told by the page of the issue; `null` as it goes. */
export function setThreads(issueId: string, threads: { all: readonly string[]; settled: readonly string[] } | null): void {
  void readFolds();
  if (threads) {
    const epoch = roots[issueId]?.epoch ?? ++settledEpochSeq;
    roots[issueId] = { ...threads, epoch };
  } else {
    delete roots[issueId];
    if (issueId in untracked(openedSettled)) {
      queueMicrotask(() => {
        if (!(issueId in roots) && issueId in untracked(openedSettled)) {
          openedSettled.update((all) => withSettledOf(all, issueId, 0, []));
        }
      });
    }
  }
}

export function foldAllThreads(issueId: string): void {
  setFolded(issueId, roots[issueId]?.all ?? []);
  openedSettled.update((all) => withSettledOf(all, issueId, roots[issueId]?.epoch ?? 0, []));
}

export function unfoldAllThreads(issueId: string): void {
  setFolded(issueId, []);
  openedSettled.update((all) => withSettledOf(all, issueId, roots[issueId]?.epoch ?? 0, roots[issueId]?.settled ?? []));
}

export function resetThreadFolds(): void {
  read = null;
  foldedRoots.set({});
  openedSettled.set({});
  roots = {};
}
registerAccountResetHook(resetThreadFolds);
