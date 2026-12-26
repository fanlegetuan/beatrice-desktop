/**
 * [INPUT]:  Account owner key and Storage persistence.
 * [OUTPUT]: Account-scoped Solo Inbox mode (`beatrice.solo-inbox.view:{owner}`),
 *           snooze map (`cc-agent.solo-inbox.snoozes:{owner}`), and automation-bound settled timestamps.
 * [POS]:    `src/state/soloInboxStore.ts`. Upstream: `useTaskListMode.ts` & `TaskInbox.tsx`.
 */
import { Storage, signal } from "nsh";
import { reportSilentError } from "../utils/diagnostics";

export const INDEFINITE_SNOOZE_UNTIL = "9999-12-31T23:59:59.999Z";

export interface TaskInboxState {
  status?: string;
  snoozedUntil?: string | null;
  snoozedAt?: string | null;
  userSendAt?: string | null;
}

export function taskSnoozeUntil(task: TaskInboxState): number {
  const until = Date.parse(task.snoozedUntil ?? "");
  const at = Date.parse(task.snoozedAt ?? "");
  const sent = Date.parse(task.userSendAt ?? "");
  if (!Number.isFinite(until) || (Number.isFinite(at) && sent > at)) return 0;
  return task.snoozedUntil === INDEFINITE_SNOOZE_UNTIL ? Infinity : until;
}

export interface SoloInboxSnooze {
  since: number;
  until: number;
}

export const soloInboxMode = signal(false);
export const soloInboxSnoozes = signal<Record<string, SoloInboxSnooze>>({});
export const soloInboxSettledAt = signal<Record<string, number>>({});

let activeOwner: string | null = null;
let hydrateSeq = 0;

const modeKey = (owner: string): string => `beatrice.solo-inbox.view:${owner}`;
const snoozeKey = (owner: string): string => `cc-agent.solo-inbox.snoozes:${owner}`;

export function resetSoloInboxState(): void {
  activeOwner = null;
  hydrateSeq += 1;
  soloInboxMode.set(false);
  soloInboxSnoozes.set({});
  soloInboxSettledAt.set({});
}

function parseSnoozes(raw: string | null): Record<string, SoloInboxSnooze> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, SoloInboxSnooze> = {};
    for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const rec = val as { since?: unknown; until?: unknown };
      if (
        typeof rec.since === "number" &&
        Number.isFinite(rec.since) &&
        typeof rec.until === "number" &&
        Number.isFinite(rec.until)
      ) {
        out[id] = { since: rec.since, until: rec.until };
      }
    }
    return out;
  } catch {
    // Corrupt stored Solo inbox snooze JSON falls back to empty map.
    return {};
  }
}

export async function hydrateSoloInboxForOwner(owner: string): Promise<void> {
  resetSoloInboxState();
  const key = owner.trim();
  if (!key) return;
  activeOwner = key;
  const seq = hydrateSeq;
  try {
    const [rawMode, rawSnoozes] = await Promise.all([
      Storage.getItem(modeKey(key)).catch((err) => {
        reportSilentError("soloInbox.readMode", err);
        return null;
      }),
      Storage.getItem(snoozeKey(key)).catch((err) => {
        reportSilentError("soloInbox.readSnoozes", err);
        return null;
      }),
    ]);
    if (seq !== hydrateSeq || activeOwner !== key) return;
    soloInboxMode.set(rawMode === "inbox");
    soloInboxSnoozes.set(parseSnoozes(rawSnoozes));
  } catch (err) {
    reportSilentError("soloInbox.hydrate", err);
  }
}

export function setSoloInboxMode(next: boolean): void {
  soloInboxMode.set(next);
  if (!activeOwner) return;
  const key = modeKey(activeOwner);
  void Storage.setItem(key, next ? "inbox" : "tasks").catch((err) => reportSilentError("soloInbox.saveMode", err));
}

export function toggleSoloInboxMode(): void {
  setSoloInboxMode(!soloInboxMode());
}

export function snoozeSoloSession(sessionId: string, untilIso: string | null, nowMs = Date.now()): void {
  const next = { ...soloInboxSnoozes() };
  if (untilIso === null) {
    delete next[sessionId];
  } else {
    const until =
      untilIso === INDEFINITE_SNOOZE_UNTIL ? Number.MAX_SAFE_INTEGER : Date.parse(untilIso);
    if (!Number.isFinite(until)) return;
    next[sessionId] = { since: nowMs, until };
  }
  soloInboxSnoozes.set(next);
  if (!activeOwner) return;
  const key = snoozeKey(activeOwner);
  void Storage.setItem(key, JSON.stringify(next)).catch((err) => reportSilentError("soloInbox.saveSnoozes", err));
}

export function clearSoloSessionSnooze(sessionId: string): void {
  snoozeSoloSession(sessionId, null);
}

export function markSoloInboxSessionRead(sessionId: string, nowMs = Date.now()): void {
  soloInboxSettledAt.update((prev) => ({ ...prev, [sessionId]: nowMs }));
}

export function getSoloInboxSessionSnoozeState(sessionId: string): {
  snoozedAt: string | null;
  snoozedUntil: string | null;
} {
  const entry = soloInboxSnoozes()[sessionId];
  if (!entry) return { snoozedAt: null, snoozedUntil: null };
  return {
    snoozedAt: new Date(entry.since).toISOString(),
    snoozedUntil:
      entry.until === Number.MAX_SAFE_INTEGER
        ? INDEFINITE_SNOOZE_UNTIL
        : new Date(entry.until).toISOString(),
  };
}
