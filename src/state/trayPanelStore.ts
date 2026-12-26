/**
 * [INPUT]:  Allowances, usage from the control plane, tasks and the Team space's inbox and runs.
 * [OUTPUT]: What the tray panel shows, and its own settings, which stay on this device.
 * [POS]:    `src/state/`. Upstream: `components/tray-panel/{TrayPanel.tsx,trayActivity.ts}`.
 */
import { Storage, signal } from "nsh";
import { buildQuotaHoverState, type QuotaHoverSection, type QuotaHoverWindow } from "./models/quotaCardModel";
import { resolveSessionLamp } from "./railPanelStore";
import { computeLiveSessionLampSignals } from "./sessionLampSignals";
import { fetchQuotaStatus } from "../transport/nodeClient";
import {
  fetchPersonalUsageHistory,
  fetchPersonalUsageTaskRanking,
  type PersonalUsageTaskRow,
  type UsageHistoryRow,
} from "../transport/nodeP2Client";
import {
  activeSpaceId,
  activeStreamingSessionIds,
  activeTeamNav,
  appMode,
  connectionMode,
  credentials,
  listedSessions,
  quotaStatus,
  refreshCurrentCredentials,
  registerAccountResetHook,
  teamInbox,
} from "./app/coreSignals";
import { openIssueInMain } from "./app/teamShellActions";
import { closeSettings, selectSoloSession } from "./app/workspaceActions";
import { getAuthEpoch, isAuthEpochCurrent } from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import {
  claudeSubUsage,
  codexSubUsage,
  personalUsageHistoryRows,
  personalUsageTaskRanking,
  refreshSubscriptionQuotasAction,
} from "./p2NodeStore";
import { spaceActiveRuns } from "./teamStore";
import { inMain } from "./windowState";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const TRAY_SOURCES = ["mine", "claude", "codex"] as const;
export type TraySource = (typeof TRAY_SOURCES)[number];
export type TrayUsageDays = 7 | 30;

export interface TrayOptions {
  order: readonly TraySource[];
  hidden: readonly TraySource[];
  privateTitles: boolean;
  lowWarning: boolean;
  days: TrayUsageDays;
}

const OPTIONS_KEY = "beatrice.windowsTray.options";
const DEFAULT_OPTIONS: TrayOptions = { order: TRAY_SOURCES, hidden: [], privateTitles: false, lowWarning: true, days: 30 };

export const trayOptions = signal<TrayOptions>(DEFAULT_OPTIONS);

export function parseTrayOptions(raw: string | null): TrayOptions {
  try {
    const stored = JSON.parse(raw ?? "{}") as Partial<Record<keyof TrayOptions, unknown>>;
    const known = (list: unknown): TraySource[] =>
      Array.isArray(list) ? [...new Set(list)].filter((source): source is TraySource => TRAY_SOURCES.includes(source)) : [];
    const order = known(stored.order);
    return {
      order: [...order, ...TRAY_SOURCES.filter((source) => !order.includes(source))],
      hidden: known(stored.hidden),
      privateTitles: stored.privateTitles === true,
      lowWarning: stored.lowWarning !== false,
      days: stored.days === 7 ? 7 : 30,
    };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

let optionsRead = false;

async function readOptions(): Promise<void> {
  if (optionsRead) return;
  optionsRead = true;
  try {
    trayOptions.set(parseTrayOptions(await Storage.getItem(OPTIONS_KEY)));
  } catch (err) {
    reportSilentError("trayPanel.readOptions", err);
  }
}

export function changeTrayOptions(patch: Partial<TrayOptions>): void {
  const before = trayOptions();
  trayOptions.set({ ...before, ...patch });
  Storage.setItem(OPTIONS_KEY, JSON.stringify(trayOptions())).catch((err) => reportSilentError("trayPanel.saveOptions", err));
  if (patch.days && patch.days !== before.days) void loadTrayHistory();
}

export function moveTraySource(source: TraySource, by: -1 | 1): void {
  const order = [...trayOptions().order];
  const from = order.indexOf(source);
  const to = from + by;
  if (to < 0 || to >= order.length) return;
  order.splice(from, 1);
  order.splice(to, 0, source);
  changeTrayOptions({ order });
}

// ---------------------------------------------------------------------------
// Allowances
// ---------------------------------------------------------------------------

const SECTION_OF: Record<TraySource, string> = { mine: "personal", claude: "claude", codex: "codex" };

export function trayAccount(source: TraySource): QuotaHoverSection | null {
  const { sections } = buildQuotaHoverState({ claude: claudeSubUsage(), codex: codexSubUsage(), personalQuota: quotaStatus() });
  return sections.find((section) => section.key === SECTION_OF[source]) ?? null;
}

export interface TrayAllowance {
  source: TraySource;
  /** The window shown for it: the shortest one. */
  window: QuotaHoverWindow;
  account: QuotaHoverSection;
}

export function trayAllowances(): TrayAllowance[] {
  const { order, hidden } = trayOptions();
  return order.flatMap((source) => {
    const account = hidden.includes(source) ? null : trayAccount(source);
    const window = account?.windows.find((entry) => entry.key === "cx-5h") ?? account?.windows[0];
    return account && window ? [{ source, window, account }] : [];
  });
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

export interface TrayUsage {
  today: number;
  total: number;
  /** One number per day, oldest first. */
  trend: readonly number[];
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Usage of the last `days` days; days without any count as nothing. */
export function summarizeTrayUsage(rows: readonly UsageHistoryRow[], days: number, now: Date): TrayUsage {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const tokens =
      (row.input_tokens ?? 0) + (row.output_tokens ?? 0) + (row.cache_read_tokens ?? 0) + (row.cache_creation_tokens ?? 0);
    byDay.set(row.day, (byDay.get(row.day) ?? 0) + tokens);
  }
  const trend = Array.from({ length: days }, (_, index) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + index);
    return byDay.get(dayKey(day)) ?? 0;
  });
  return { today: trend.at(-1) ?? 0, total: trend.reduce((sum, tokens) => sum + tokens, 0), trend };
}

export interface TrayLoad<T> {
  value: T | null;
  loading: boolean;
  failed: boolean;
  /** Some of the nodes did not answer. */
  partial: boolean;
}

const nothing = <T>(): TrayLoad<T> => ({ value: null, loading: false, failed: false, partial: false });

export const trayHistory = signal<TrayLoad<TrayUsage & { at: number }>>(nothing());
export const trayRanking = signal<TrayLoad<readonly PersonalUsageTaskRow[]>>(nothing());

let historyRun = 0;
let rankingRun = 0;

registerAccountResetHook(() => {
  historyRun += 1;
  rankingRun += 1;
  trayHistory.set(nothing());
  trayRanking.set(nothing());
});

export async function loadTrayHistory(): Promise<void> {
  const run = ++historyRun;
  const { days } = trayOptions();
  const creds = credentials();
  if (!creds) return;
  const summarize = (rows: readonly UsageHistoryRow[]) => ({ ...summarizeTrayUsage(rows, days, new Date()), at: Date.now() });
  if (connectionMode() !== "real") {
    trayHistory.set({ ...nothing(), value: summarize(personalUsageHistoryRows()) });
    return;
  }
  trayHistory.update((prev) => ({ ...prev, loading: true }));
  try {
    const result = await fetchPersonalUsageHistory(creds, days, refreshCurrentCredentials);
    if (run !== historyRun) return;
    trayHistory.set({
      value: summarize(result.daily_by_engine_model),
      loading: false,
      failed: false,
      partial: (result.errors ?? []).length > 0,
    });
  } catch (err) {
    reportSilentError("trayPanel.history", err);
    if (run === historyRun) trayHistory.update((prev) => ({ ...prev, loading: false, failed: true, partial: true }));
  }
}

export async function loadTrayRanking(): Promise<void> {
  const run = ++rankingRun;
  const creds = credentials();
  if (!creds) return;
  if (connectionMode() !== "real") {
    trayRanking.set({ ...nothing(), value: personalUsageTaskRanking() });
    return;
  }
  trayRanking.update((prev) => ({ ...prev, loading: true }));
  try {
    const today = dayKey(new Date());
    const result = await fetchPersonalUsageTaskRanking(creds, today, today, refreshCurrentCredentials);
    if (run !== rankingRun) return;
    trayRanking.set({ value: result.tasks, loading: false, failed: false, partial: (result.errors ?? []).length > 0 });
  } catch (err) {
    reportSilentError("trayPanel.ranking", err);
    if (run === rankingRun) trayRanking.update((prev) => ({ ...prev, loading: false, failed: true }));
  }
}

async function loadAllowances(): Promise<void> {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) return;
  const epoch = getAuthEpoch();
  const [quota] = await Promise.allSettled([
    fetchQuotaStatus(creds, refreshCurrentCredentials),
    refreshSubscriptionQuotasAction("real", creds, true, refreshCurrentCredentials),
  ]);
  if (quota.status === "fulfilled" && isAuthEpochCurrent(epoch)) quotaStatus.set(quota.value);
}

/** Everything the panel shows, read again: when it opens and on request. */
export async function refreshTrayPanel(): Promise<void> {
  await readOptions();
  await Promise.all([loadAllowances(), loadTrayHistory()]);
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

export interface TrayRow {
  id: string;
  title: string;
  open: () => void;
}

export function openTraySession(sessionId: string): void {
  inMain(() => {
    closeSettings();
    appMode.set("solo");
    selectSoloSession(sessionId);
  });
}

function openTrayIssue(nav: "inbox" | "issues", issueId: string | undefined): void {
  inMain(() => {
    closeSettings();
    appMode.set("team");
  });
  activeTeamNav.set(nav);
  if (issueId) void openIssueInMain(issueId);
}

/** Tasks waiting to be looked at and those at work: the open space's in Team, one's own otherwise. */
export function trayActivity(): { unread: TrayRow[]; running: TrayRow[] } {
  if (appMode() === "team" && activeSpaceId()) {
    const runs = new Map<string, TrayRow>();
    for (const { status, issue_id: id, issue_title: title } of spaceActiveRuns()) {
      if (status === "running" && id && title) runs.set(id, { id, title, open: () => openTrayIssue("issues", id) });
    }
    return {
      unread: teamInbox()
        .filter((item) => item.unread)
        .slice(0, 12)
        .map((item) => ({
          id: item.id,
          title: item.goal_title || item.title,
          open: () => openTrayIssue("inbox", item.issue_id || undefined),
        })),
      running: [...runs.values()],
    };
  }
  const lamps = computeLiveSessionLampSignals();
  const streaming = activeStreamingSessionIds();
  const rows = listedSessions()
    .filter((session) => !session.archived && session.title.trim())
    .map((session) => {
      const lamp = resolveSessionLamp(session.id, lamps);
      return {
        row: { id: session.id, title: session.title, open: () => openTraySession(session.id) },
        unread: lamp.dotTone !== null,
        running: lamp.running || Boolean(streaming[session.id]),
      };
    });
  return { unread: rows.filter((r) => r.unread).map((r) => r.row), running: rows.filter((r) => r.running).map((r) => r.row) };
}
