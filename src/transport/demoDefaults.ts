/**
 * [INPUT]:  Default engine capability shapes, deterministic timestamp, and lazy runtime Demo data registration.
 * [OUTPUT]: Lightweight eager leaf (`DEMO_FIXED_TS`, `DEMO_CAPABILITIES`, and `getDemo*` getters) so production
 *           startup never pulls the 40 KB `mockScenario.ts` payload into the eager bundle.
 * [POS]:    `src/transport/`.
 */
import type {
  AgentCapabilitiesSummary,
  ReviewEvidenceResult,
  WorkspaceFsEntry,
} from "./types";

/** Deterministic base timestamp for fixed visual-baseline Demo scenarios. */
export const DEMO_FIXED_TS = 1_797_000_000_000;

export const DEMO_CAPABILITIES: Record<"claude-code" | "codex", AgentCapabilitiesSummary> = {
  "claude-code": {
    engine: "claude-code",
    defaultModel: "claude-sonnet-4-6",
    permissionModes: ["default", "acceptEdits", "plan", "auto", "bypassPermissions"],
    hasFastMode: true,
    planModeSupported: true,
    effortLevels: ["low", "medium", "high", "max"],
    authMode: "anthropic_gateway",
    availableModels: [
      {
        id: "claude-sonnet-4-6",
        label: "Claude Sonnet 4.6",
        engine: "claude-code",
        isDefault: true,
        supportsFastMode: true,
        effortLevels: ["low", "medium", "high"],
        defaultEffort: "medium",
        contextWindow: 1_000_000,
        icon: "xd",
        providerId: "awb-server",
        sortOrder: 1,
        description: "Balanced speed and code reasoning for everyday engineering",
        pricing: {
          currency: "USD",
          inputPerMtok: 3,
          outputPerMtok: 15,
          cacheReadPerMtok: 0.3,
          cacheCreatePerMtok: 3.75,
          effectiveInputPerMtok: 2.25,
          effectiveOutputPerMtok: 11.25,
          effectiveCacheReadPerMtok: 0.225,
          effectiveCacheCreatePerMtok: 2.8125,
        },
      },
      {
        id: "claude-opus-4-6",
        label: "Claude Opus 4.6",
        engine: "claude-code",
        supportsFastMode: true,
        effortLevels: ["low", "medium", "high", "max"],
        defaultEffort: "high",
        contextWindow: 1_000_000,
        icon: "claude",
        providerId: "awb-server",
        sortOrder: 2,
        description: "Flagship depth for multi-file architecture and hard debugging",
        pricing: {
          currency: "USD",
          inputPerMtok: 15,
          outputPerMtok: 75,
          cacheReadPerMtok: 1.5,
          cacheCreatePerMtok: 18.75,
        },
      },
      {
        id: "claude-haiku-4-5",
        label: "Claude Haiku 4.5",
        engine: "claude-code",
        effortLevels: ["low", "medium"],
        defaultEffort: "low",
        contextWindow: 200_000,
        icon: "claude",
        providerId: "awb-server",
        sortOrder: 3,
        description: "Fast lightweight helper for quick edits and summaries",
        pricing: {
          currency: "USD",
          inputPerMtok: 0,
          outputPerMtok: 0,
          free: true,
        },
      },
      {
        id: "gpt-5.4",
        label: "GPT-5.4",
        engine: "claude-code",
        supportsFastMode: false,
        effortLevels: ["low", "medium", "high"],
        defaultEffort: "medium",
        contextWindow: 1_000_000,
        icon: "codex",
        providerId: "awb-server",
        sortOrder: 4,
        description: "Cross-engine flagship available in both Claude Code and Codex",
        pricing: {
          currency: "USD",
          inputPerMtok: 2.5,
          outputPerMtok: 10,
          cacheReadPerMtok: 0.25,
        },
      },
    ],
  },
  codex: {
    engine: "codex",
    defaultModel: "gpt-5.4",
    permissionModes: ["default", "auto", "bypassPermissions"],
    hasFastMode: false,
    planModeSupported: true,
    effortLevels: ["low", "medium", "high", "xhigh"],
    authMode: "openai_proxy",
    availableModels: [
      {
        id: "gpt-5.4",
        label: "GPT-5.4 (Codex)",
        engine: "codex",
        isDefault: true,
        effortLevels: ["low", "medium", "high", "xhigh"],
        defaultEffort: "medium",
        contextWindow: 272_000,
        icon: "codex",
        providerId: "awb-server",
        sortOrder: 4,
        description: "Cross-engine flagship available in both Claude Code and Codex",
        pricing: {
          currency: "USD",
          inputPerMtok: 2.5,
          outputPerMtok: 10,
          cacheReadPerMtok: 0.25,
        },
      },
      {
        id: "gpt-5.3-codex",
        label: "GPT-5.3 Codex",
        engine: "codex",
        effortLevels: ["medium", "high"],
        defaultEffort: "medium",
        contextWindow: 200_000,
        icon: "codex",
        providerId: "awb-server",
        sortOrder: 5,
        description: "Dedicated agentic coding model tuned for Codex runtime",
        pricing: {
          currency: "USD",
          inputPerMtok: 1.5,
          outputPerMtok: 2.5,
          cacheReadPerMtok: 0.15,
        },
      },
    ],
  },
};

export interface DemoRuntimeData {
  fileContents: Record<string, string>;
  fsTree: Record<string, WorkspaceFsEntry[]>;
  reviewEvidence: ReviewEvidenceResult;
  streamReply: string;
}

const EMPTY_REVIEW_EVIDENCE: ReviewEvidenceResult = {
  isGitRepo: true,
  dirty: false,
  branch: "main",
  stagedFiles: [],
  unstagedFiles: [],
  untrackedFiles: [],
  stagedDiff: "",
  unstagedDiff: "",
};

let runtimeData: DemoRuntimeData | null = null;

export function registerDemoRuntimeData(data: DemoRuntimeData): void {
  runtimeData = data;
}

export function getDemoFileContents(): Record<string, string> {
  return runtimeData?.fileContents ?? {};
}

export function getDemoFsTree(): Record<string, WorkspaceFsEntry[]> {
  return runtimeData?.fsTree ?? {};
}

export function getDemoReviewEvidence(): ReviewEvidenceResult {
  return runtimeData?.reviewEvidence ?? EMPTY_REVIEW_EVIDENCE;
}

export function getDemoStreamReply(): string {
  return runtimeData?.streamReply ?? "";
}
