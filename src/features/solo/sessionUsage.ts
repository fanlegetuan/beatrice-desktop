/**
 * [INPUT]:  A session, its messages, the 30-day token ledger and the model catalogue.
 * [OUTPUT]: What the strip below a composer shows of it: tokens, cost, how full the context is.
 * [POS]:    `src/features/solo/`, shared by the main conversation and side chats.
 */
import { totalUsageTokens, usageContextTokens } from "../../agent/usage/turnUsage";
import { capabilitiesByEngine, messagesBySession } from "../../state/appStore";
import { sessionTokenTotalsById } from "../../state/p2NodeStore";
import type { SoloMessageUsage, SoloSessionItem } from "../../transport/types";

const DEFAULT_CONTEXT_WINDOW = 200_000;

export interface SessionUsage {
  tokenTotal: number;
  /** The total was counted by the server, not added up from the messages here. */
  fromLedger: boolean;
  costUsd: number;
  latestTurn: SoloMessageUsage | undefined;
  contextTokens: number;
  contextWindow: number;
  contextPct: number;
}

function positive(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function sessionUsageOf(session: SoloSessionItem | null): SessionUsage {
  const messages = session ? (messagesBySession()[session.id] ?? []) : [];
  const totals = sessionTokenTotalsById();
  const ledger = session ? (totals[session.serverSessionId || session.id] ?? totals[session.id] ?? 0) : 0;
  const summedCost = messages.reduce((sum, m) => sum + positive(m.usage?.costUsd), 0);
  const storedCost = positive(session?.totalCostUsd);
  const contextTokens = usageContextTokens(messages.findLast((m) => usageContextTokens(m.usage) > 0)?.usage);
  const model = (session ? (capabilitiesByEngine()[session.engine]?.availableModels ?? []) : []).find(
    (m) => m.id === session?.model || m.id.endsWith(`/${session?.model}`),
  ) as { contextWindow?: number } | undefined;
  const contextWindow = positive(model?.contextWindow) || DEFAULT_CONTEXT_WINDOW;
  return {
    // A stored cost without a ledger total comes from an old session: the cost is shown instead of a partial count.
    tokenTotal: ledger || (storedCost ? 0 : messages.reduce((sum, m) => sum + totalUsageTokens(m.usage), 0)),
    fromLedger: ledger > 0,
    costUsd: summedCost || storedCost,
    latestTurn: messages.findLast((m) => m.role === "assistant" && totalUsageTokens(m.usage) > 0)?.usage,
    contextTokens,
    contextWindow,
    contextPct: Math.min(100, (contextTokens / contextWindow) * 100),
  };
}
