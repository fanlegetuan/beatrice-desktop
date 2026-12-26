import { signal } from "nsh";
import { reportSilentError } from "../utils/diagnostics";
import type { RefreshTokenFn } from "../transport/nodeClient";
import {
  fetchOperatorUsage,
  resetServerMemory,
  type OperatorUsageRecord,
} from "../transport/nodeM3Client";
import {
  fetchEmployeeActivity,
  fetchEmployeeRunCounts,
  type TeamEmployeeActivityWireRow,
} from "../transport/teamClient";
import type { AwbSessionCredentials, ConnectionMode } from "../transport/types";
import {
  loadSettingsGeneralPrefs,
  resetSettingsGeneralPrefs,
} from "./settingsGeneralModel";
import {
  loadSettingsAppearanceSoloPrefs,
  resetSettingsAppearanceSoloPrefs,
} from "./settingsAppearanceSoloModel";
import {
  loadSettingsAdvancedBatchPrefs,
  resetSettingsAdvancedBatchPrefs,
} from "./models/settingsAdvancedBatchModel";
import {
  loadChatLayoutPrefsFromStorage,
  resetChatLayoutPrefsState,
} from "./chatLayoutPreferenceStore";
import { loadTeamShellPrefs, resetTeamShellPrefs } from "./models/teamShellModel";
import { loadTeamInboxPrefs, resetTeamInboxPrefs } from "./inboxModel";
import { loadIssueViewsPrefs, resetIssueViewsPrefs } from "./models/issueViewsModel";
import { loadIssueDetailPrefs, resetIssueDetailPrefs } from "./models/issueDetailModel";
import { loadEmployeesChatPrefs, resetEmployeesChatPrefs } from "./models/employeesChatModel";
import { loadOrgPagesPrefs, resetOrgPagesPrefs } from "./models/orgPagesModel";


export const highlightedSettingsSection = signal<string | null>(null);
export const operatorUsageRecords = signal<OperatorUsageRecord[]>([]);
export const employeeRunCounts = signal<Array<{ employee_id: string; run_count: number }>>([]);
export const employeeActivityRows = signal<TeamEmployeeActivityWireRow[]>([]);

let waveDPrefGeneration = 0;

export function resetWaveDState(): void {
  waveDPrefGeneration += 1;
  highlightedSettingsSection.set(null);
  operatorUsageRecords.set([]);
  employeeRunCounts.set([]);
  employeeActivityRows.set([]);
  resetSettingsGeneralPrefs();
  resetSettingsAppearanceSoloPrefs();
  resetSettingsAdvancedBatchPrefs();
  resetChatLayoutPrefsState();
  resetTeamShellPrefs();
  resetTeamInboxPrefs();
  resetIssueViewsPrefs();
  resetIssueDetailPrefs();
  resetEmployeesChatPrefs();
  resetOrgPagesPrefs();
}

export async function loadWaveDPrefsFromStorage(explicitOwner?: string): Promise<void> {
  waveDPrefGeneration += 1;
  await Promise.all([
    loadSettingsGeneralPrefs(explicitOwner),
    loadSettingsAppearanceSoloPrefs(explicitOwner),
    loadSettingsAdvancedBatchPrefs(explicitOwner),
    loadChatLayoutPrefsFromStorage(explicitOwner),
    loadTeamShellPrefs(explicitOwner),
    loadTeamInboxPrefs(explicitOwner),
    loadIssueViewsPrefs(explicitOwner),
    loadIssueDetailPrefs(explicitOwner),
    loadEmployeesChatPrefs(explicitOwner),
    loadOrgPagesPrefs(explicitOwner),
  ]);
}

export function seedDemoWaveDState(): void {
  highlightedSettingsSection.set(null);
  operatorUsageRecords.set([
    { id: "ou-1", date: "2026-12-11", engine: "claude-code", model: "claude-sonnet-4-6", inputTokens: 82_400, outputTokens: 21_600, costUsd: 0.57 },
    { id: "ou-2", date: "2026-12-10", engine: "codex", model: "gpt-5.4", inputTokens: 48_200, outputTokens: 14_800, costUsd: 0.34 },
    { id: "ou-3", date: "2026-12-09", engine: "claude-code", model: "claude-haiku-4-5", inputTokens: 19_500, outputTokens: 6_100, costUsd: 0.06 },
  ]);
  employeeRunCounts.set([
    { employee_id: "emp-amadeus", run_count: 31 },
    { employee_id: "emp-codex", run_count: 17 },
  ]);
}

export async function loadRealWaveDData(
  creds: AwbSessionCredentials,
  spaceId: string | undefined,
  refreshToken: RefreshTokenFn,
): Promise<void> {
  const gen = waveDPrefGeneration;
  if (!spaceId) {
    const usage = await fetchOperatorUsage(creds, 30, refreshToken).catch((err) => {
      reportSilentError("settingsWaveD.operatorUsage", err);
      return [];
    });
    if (gen !== waveDPrefGeneration) return;
    operatorUsageRecords.set(usage);
    employeeRunCounts.set([]);
    employeeActivityRows.set([]);
    return;
  }
  const [usage, counts, activity] = await Promise.all([
    fetchOperatorUsage(creds, 30, refreshToken).catch((err) => {
      reportSilentError("settingsWaveD.operatorUsage", err);
      return [];
    }),
    fetchEmployeeRunCounts(creds, spaceId, refreshToken).catch((err) => {
      reportSilentError("settingsWaveD.employeeRunCounts", err);
      return [];
    }),
    fetchEmployeeActivity(creds, spaceId, 30, refreshToken).catch((err) => {
      reportSilentError("settingsWaveD.employeeActivity", err);
      return [];
    }),
  ]);
  if (gen !== waveDPrefGeneration) return;
  operatorUsageRecords.set(usage);
  employeeRunCounts.set(counts);
  employeeActivityRows.set(activity);
}

/** Empties what the agents remember on the server, and says how many entries that were. */
export async function resetMemoryAction(params: { mode: ConnectionMode; creds: AwbSessionCredentials | null; refreshToken: RefreshTokenFn }): Promise<number> {
  if (params.mode !== "real" || !params.creds) return 0;
  return (await resetServerMemory(params.creds, params.refreshToken)).removedCount;
}
