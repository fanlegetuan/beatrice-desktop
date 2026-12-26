/**
 * [INPUT]:  -
 * [OUTPUT]: `learnRuns`: the skills being learned from conversations, kept on this computer for the account.
 * [POS]:    `src/state/`, a leaf; who changes them is `app/learning.ts`. Upstream: `learn-host/runStore.ts`.
 */
import { Storage, signal } from "nsh";
import { reportSilentError } from "./diagnosticsStore";
import { scopedStorageKey } from "./persistence";

export type LearnStatus = "collecting" | "distilling" | "awaiting-review" | "applied" | "discarded" | "failed" | "cancelled";

export interface LearnRun {
  id: string;
  status: LearnStatus;
  /** What the user has asked for; "" for the conversation itself. */
  input: string;
  /** Where it was asked. */
  sourceSessionId: string;
  /** Where it is worked out: a task of its own, in a project of its own. */
  sessionId?: string;
  workspaceId?: string;
  rootUri?: string;
  skillName?: string;
  /** Another one: what was looked at is no longer what is there. */
  proposalKey?: string;
  warnings?: string[];
  error?: string;
  updatedAt: number;
}

const SUFFIX = "learnRuns.v1";
const MOST_KEPT = 50;

export const learnRuns = signal<LearnRun[]>([]);

export function saveLearnRuns(runs: LearnRun[]): void {
  const kept = runs.slice(0, MOST_KEPT);
  learnRuns.set(kept);
  const key = scopedStorageKey(SUFFIX);
  if (key) void Promise.resolve(Storage.setItem(key, JSON.stringify(kept))).catch((err) => reportSilentError("learn.save", err));
}

export async function loadLearnRuns(): Promise<void> {
  const key = scopedStorageKey(SUFFIX);
  try {
    const stored: unknown = key ? JSON.parse((await Storage.getItem(key)) ?? "[]") : [];
    learnRuns.set(Array.isArray(stored) ? (stored as LearnRun[]) : []);
  } catch (err) {
    reportSilentError("learn.load", err);
    learnRuns.set([]);
  }
}
