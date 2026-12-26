/**
 * [INPUT]:  Usage from the control plane: the user's own over all nodes, and that of a whole node for its leader.
 * [OUTPUT]: What the usage page shows, each part with its own loading and failure; `usageChanged` reads it again
 *           while the page is open.
 * [POS]:    `src/state/`. Upstream: `hooks/useAwbUsageHistory.ts`, `settings/usage/{NodeUsageScope,NodeUsageSection}.tsx`.
 */
import { signal, untracked } from "nsh";
import {
  checkNodeUsageAccess,
  fetchNodeUsage,
  fetchPersonalUsageHistory,
  fetchPersonalUsageTaskRanking,
  type NodeUsageHistoryResult,
  type NodeUsageQuotaResult,
  type PersonalUsageTaskRow,
  type UsageHistoryRow,
} from "../transport/nodeP2Client";
import type { AwbSessionCredentials } from "../transport/types";
import { connectionMode, credentials, refreshCurrentCredentials, registerAccountResetHook } from "./app/coreSignals";
import { reportSilentError } from "./diagnosticsStore";
import { personalUsageHistoryRows, personalUsageTaskRanking } from "./p2NodeStore";

/** The most the servers return. */
export const USAGE_HISTORY_DAYS = 280;

export interface UsagePart<T> {
  /** What was last read; it stays while newer data loads or fails. */
  value: T | null;
  loading: boolean;
  failed: boolean;
  /** Some of the nodes did not answer. */
  partial: boolean;
}

export interface UsageRanking {
  start: string;
  end: string;
  tasks: readonly PersonalUsageTaskRow[];
  coverageStart: string;
}

const blank = <T>(): UsagePart<T> => ({ value: null, loading: false, failed: false, partial: false });

export const usageScope = signal<"personal" | "node">("personal");
/** Only the leader of a node may see its usage. */
export const nodeUsageAllowed = signal(false);
export const usageHistory = signal<UsagePart<readonly UsageHistoryRow[]>>(blank());
export const usageRanking = signal<UsagePart<UsageRanking>>(blank());
export const nodeHistory = signal<UsagePart<NodeUsageHistoryResult>>(blank());
export const nodeQuotas = signal<UsagePart<NodeUsageQuotaResult>>(blank());

const pageOpen = signal(false);
let rankingDays: { start: string; end: string } | null = null;

type Part = typeof usageHistory | typeof usageRanking | typeof nodeHistory | typeof nodeQuotas;
const runs = new Map<Part, number>();
const nextRun = (part: Part): number => {
  const run = (runs.get(part) ?? 0) + 1;
  runs.set(part, run);
  return run;
};

registerAccountResetHook(() => {
  usageScope.set("personal");
  nodeUsageAllowed.set(false);
  for (const part of [usageHistory, usageRanking, nodeHistory, nodeQuotas]) {
    nextRun(part);
    part.set(blank());
  }
});

async function read<T>(
  part: { (): UsagePart<T>; set: (next: UsagePart<T>) => void },
  request: (creds: AwbSessionCredentials) => Promise<{ value: T; partial: boolean }>,
): Promise<void> {
  const creds = credentials();
  if (!creds) return;
  const key = part as unknown as Part;
  const run = nextRun(key);
  // Yield one microtask before writing `loading: true` so calling from an effect never triggers a synchronous secondary flush.
  await Promise.resolve();
  if (runs.get(key) !== run) return;
  part.set({ ...untracked(part), loading: true });
  try {
    const { value, partial } = await request(creds);
    if (runs.get(key) === run) part.set({ value, partial, loading: false, failed: false });
  } catch (err) {
    if (runs.get(key) !== run) return;
    part.set({ ...part(), loading: false, failed: true });
    if (String(err instanceof Error ? err.message : err).includes("node_usage_forbidden")) {
      nodeUsageAllowed.set(false);
      usageScope.set("personal");
    } else {
      reportSilentError("usagePage", err);
    }
  }
}

export function loadUsageHistory(): Promise<void> {
  if (connectionMode() !== "real") {
    usageHistory.set({ ...blank(), value: personalUsageHistoryRows() });
    return Promise.resolve();
  }
  return read(usageHistory, async (creds) => {
    const result = await fetchPersonalUsageHistory(creds, USAGE_HISTORY_DAYS, refreshCurrentCredentials);
    return { value: result.daily_by_engine_model, partial: (result.errors ?? []).length > 0 };
  });
}

export function loadUsageRanking(start: string, end: string): Promise<void> {
  rankingDays = { start, end };
  if (connectionMode() !== "real") {
    usageRanking.set({ ...blank(), value: { start, end, tasks: personalUsageTaskRanking(), coverageStart: "" } });
    return Promise.resolve();
  }
  return read(usageRanking, async (creds) => {
    const result = await fetchPersonalUsageTaskRanking(creds, start, end, refreshCurrentCredentials);
    return {
      value: { start, end, tasks: result.tasks, coverageStart: result.coverage_start ?? "" },
      partial: (result.errors ?? []).length > 0,
    };
  });
}

/** Nodes count their days in this time zone. */
export function nodeUsageDay(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function loadNodeHistory(): Promise<void> {
  if (connectionMode() !== "real") return Promise.resolve();
  const end = nodeUsageDay();
  const start = new Date(Date.parse(`${end}T00:00:00Z`) - (USAGE_HISTORY_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return read(nodeHistory, async (creds) => ({
    value: await fetchNodeUsage<NodeUsageHistoryResult>(creds, { view: "history", start_date: start, end_date: end }, refreshCurrentCredentials),
    partial: false,
  }));
}

export function loadNodeQuotas(): Promise<void> {
  if (connectionMode() !== "real") return Promise.resolve();
  return read(nodeQuotas, async (creds) => ({
    value: await fetchNodeUsage<NodeUsageQuotaResult>(creds, { view: "quota" }, refreshCurrentCredentials),
    partial: false,
  }));
}

export function chooseUsageScope(scope: "personal" | "node"): void {
  usageScope.set(scope);
  if (scope !== "node") return;
  void loadNodeHistory();
  void loadNodeQuotas();
}

/** Returns what to call when the page closes. */
export function openUsagePage(): () => void {
  pageOpen.set(true);
  usageScope.set("personal");
  void loadUsageHistory();
  const creds = credentials();
  if (creds && connectionMode() === "real") {
    checkNodeUsageAccess(creds, refreshCurrentCredentials)
      .then(({ allowed }) => {
        if (credentials()?.userId === creds.userId) nodeUsageAllowed.set(allowed);
      })
      .catch((err) => reportSilentError("usagePage.access", err));
  }
  return () => pageOpen.set(false);
}

export function usageChanged(scope: "personal" | "node"): void {
  if (!pageOpen()) return;
  if (scope === "node") {
    if (usageScope() === "node") chooseUsageScope("node");
    return;
  }
  void loadUsageHistory();
  if (rankingDays) void loadUsageRanking(rankingDays.start, rankingDays.end);
}
