/**
 * INPUT:  Hydrated remote `SoloMessage[]` and live local `SoloMessage[]`
 * OUTPUT: Pure `mergeHydratedHistoryWithLiveMessages` reconciliation engine
 * POS:    Pure leaf history-alignment module (`src/state/app/`, re-exported by `soloSessionHistory.ts`)
 */
import type { SoloMessage } from "../../transport/types";

const FLUSHED_LIVE_TURN_WINDOW_MS = 120_000;

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function normalizeRemoteUuid(msg: SoloMessage): string {
  return typeof msg.remoteUuid === "string" ? msg.remoteUuid.trim() : "";
}

function isSyntheticToolCallId(id: string): boolean {
  return /^(?:tool|codex-tool)-\d+$/.test(id);
}

function areToolCallsAligned(h: SoloMessage, l: SoloMessage): boolean {
  const hCalls = h.toolCalls ?? [];
  const lCalls = l.toolCalls ?? [];
  if (hCalls.length !== lCalls.length) return false;
  for (let i = 0; i < hCalls.length; i += 1) {
    const hc = hCalls[i];
    const lc = lCalls[i];
    if (hc.name !== lc.name) return false;
    const hOut = normalizeLineEndings(hc.output ?? "");
    const lOut = normalizeLineEndings(lc.output ?? "");
    if (hOut !== lOut) return false;
    const hId = typeof hc.id === "string" ? hc.id.trim() : "";
    const lId = typeof lc.id === "string" ? lc.id.trim() : "";
    const hReal = Boolean(hId && !isSyntheticToolCallId(hId));
    const lReal = Boolean(lId && !isSyntheticToolCallId(lId));
    if (hReal && lReal) {
      // Trusted real tool_use/function_call IDs: matching ID aligns (tolerating live vs JSONL input
      // summary formatting), while distinct real IDs always prove distinct tool invocations.
      if (hId !== lId) return false;
      continue;
    }
    if (normalizeLineEndings(hc.summary ?? "") !== normalizeLineEndings(lc.summary ?? "")) {
      return false;
    }
  }
  return true;
}

function sharesToolCallIdentity(a: SoloMessage, b: SoloMessage): boolean {
  const aCalls = a.toolCalls;
  const bCalls = b.toolCalls;
  if (!aCalls?.length || !bCalls?.length) return false;
  const aIds = new Set(aCalls.map((tc) => tc.id.trim()).filter((id) => Boolean(id && !isSyntheticToolCallId(id))));
  if (aIds.size === 0) return false;
  return bCalls.some((tc) => {
    const id = tc.id.trim();
    return Boolean(id && !isSyntheticToolCallId(id) && aIds.has(id));
  });
}

function hasConflictingToolCalls(a: SoloMessage, b: SoloMessage): boolean {
  const aCalls = a.toolCalls;
  const bCalls = b.toolCalls;
  if (!aCalls?.length || !bCalls?.length) return false;
  if (sharesToolCallIdentity(a, b)) return false;
  const aRealIds = aCalls.map((tc) => tc.id.trim()).filter((id) => Boolean(id && !isSyntheticToolCallId(id)));
  const bRealIds = bCalls.map((tc) => tc.id.trim()).filter((id) => Boolean(id && !isSyntheticToolCallId(id)));
  if (aRealIds.length > 0 && bRealIds.length > 0) {
    // Disjoint real tool call IDs always denote distinct turns even when running the same tool name.
    return true;
  }
  const bSigSet = new Set(bCalls.map((tc) => `${tc.name}\u0000${normalizeLineEndings(tc.summary ?? "")}`));
  return !aCalls.some((tc) => bSigSet.has(`${tc.name}\u0000${normalizeLineEndings(tc.summary ?? "")}`));
}

function stableJsonFingerprint(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value) && value.length === 0) return "";
  const canonicalize = (node: unknown): unknown => {
    if (typeof node === "string") return normalizeLineEndings(node);
    if (Array.isArray(node)) return node.map(canonicalize);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(node as Record<string, unknown>).sort()) {
        const v = (node as Record<string, unknown>)[k];
        if (v !== undefined) out[k] = canonicalize(v);
      }
      return out;
    }
    return node;
  };
  try {
    return JSON.stringify(canonicalize(value));
  } catch {
    return String(value);
  }
}

function mediaItemsFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.mediaItems);
}

function generatedFilesFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.generatedFiles);
}

function agentReferencesFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.agentReferences);
}

function errorRecordFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.errorRecord);
}

function systemCardFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.systemCard);
}

function handoffFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.handoff);
}

function approvalFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.approval);
}

function agentTasksFingerprint(msg: SoloMessage): string {
  return stableJsonFingerprint(msg.agentTasks);
}

function hasStructuredPayload(msg: SoloMessage): boolean {
  return Boolean(
    (msg.toolCalls && msg.toolCalls.length > 0) ||
      (msg.mediaItems && msg.mediaItems.length > 0) ||
      (msg.generatedFiles && msg.generatedFiles.length > 0) ||
      (msg.agentReferences && msg.agentReferences.length > 0) ||
      msg.errorRecord ||
      msg.systemCard ||
      msg.handoff ||
      msg.approval ||
      (msg.agentTasks && msg.agentTasks.length > 0),
  );
}

/**
 * Trusted identity match across sources: exact canonical message `id`, or matching non-empty
 * server `remoteUuid` with identical role. Never uses whitespace-collapsed text heuristics.
 */
function hasTrustedIdentityMatch(hydratedItem: SoloMessage, liveItem: SoloMessage): boolean {
  if (hydratedItem.id === liveItem.id) return true;
  if (hydratedItem.role !== liveItem.role) return false;
  const hUuid = normalizeRemoteUuid(hydratedItem);
  const lUuid = normalizeRemoteUuid(liveItem);
  return Boolean(hUuid && lUuid && hUuid === lUuid);
}

/**
 * Exact semantic equivalence check for cross-source history alignment when canonical IDs differ:
 * - Honors trusted `id` / `remoteUuid` first (conflicting non-empty `remoteUuid` values are always distinct).
 * - Preserves internal spaces, indentation, and newlines verbatim (normalizes CRLF/CR to LF only).
 * - Distinguishes incomplete local streaming replies, attachments/media/files/references, tool events,
 *   errors, approvals, handoffs, system cards, and subagent tasks so no distinct turn is silently dropped.
 */
function isContentAlignedMessage(hydratedItem: SoloMessage, liveItem: SoloMessage): boolean {
  if (hasTrustedIdentityMatch(hydratedItem, liveItem)) return true;
  if (hydratedItem.role !== liveItem.role) return false;

  const hUuid = normalizeRemoteUuid(hydratedItem);
  const lUuid = normalizeRemoteUuid(liveItem);
  if (hUuid && lUuid && hUuid !== lUuid) return false;

  // Never collapse an incomplete local streaming reply into a completed remote record.
  if (Boolean(hydratedItem.streaming) !== Boolean(liveItem.streaming)) return false;

  const hText = normalizeLineEndings(hydratedItem.content);
  const lText = normalizeLineEndings(liveItem.content);
  if (hText !== lText) return false;
  if (hText.length === 0 && !hasStructuredPayload(hydratedItem) && !hasStructuredPayload(liveItem)) {
    return false;
  }

  if (!areToolCallsAligned(hydratedItem, liveItem)) return false;
  if (mediaItemsFingerprint(hydratedItem) !== mediaItemsFingerprint(liveItem)) return false;
  if (generatedFilesFingerprint(hydratedItem) !== generatedFilesFingerprint(liveItem)) return false;
  if (agentReferencesFingerprint(hydratedItem) !== agentReferencesFingerprint(liveItem)) return false;
  if (errorRecordFingerprint(hydratedItem) !== errorRecordFingerprint(liveItem)) return false;
  if (systemCardFingerprint(hydratedItem) !== systemCardFingerprint(liveItem)) return false;
  if (handoffFingerprint(hydratedItem) !== handoffFingerprint(liveItem)) return false;
  if (approvalFingerprint(hydratedItem) !== approvalFingerprint(liveItem)) return false;
  if (agentTasksFingerprint(hydratedItem) !== agentTasksFingerprint(liveItem)) return false;

  return true;
}

function isMatchingFlushedMessage(hydratedItem: SoloMessage, liveItem: SoloMessage): boolean {
  if (!isContentAlignedMessage(hydratedItem, liveItem)) return false;
  if (hasTrustedIdentityMatch(hydratedItem, liveItem)) return true;
  return Math.abs(hydratedItem.createdAt - liveItem.createdAt) <= FLUSHED_LIVE_TURN_WINDOW_MS;
}

function isPartialAssistantOfLiveTurn(
  hUser: SoloMessage,
  hAsst: SoloMessage,
  liveUser: SoloMessage,
  liveAsst: SoloMessage,
): boolean {
  if (hAsst.role !== "assistant" || liveAsst.role !== "assistant") return false;
  if (!liveAsst.streaming) return false;

  // 1. Trusted identity conflicts always prove distinct turns (never collapse).
  const hUserUuid = normalizeRemoteUuid(hUser);
  const lUserUuid = normalizeRemoteUuid(liveUser);
  if (hUserUuid && lUserUuid && hUserUuid !== lUserUuid) return false;
  const hAsstUuid = normalizeRemoteUuid(hAsst);
  const lAsstUuid = normalizeRemoteUuid(liveAsst);
  if (hAsstUuid && lAsstUuid && hAsstUuid !== lAsstUuid) return false;
  if (hasConflictingToolCalls(hAsst, liveAsst)) return false;

  const trustedSameTurn =
    hasTrustedIdentityMatch(hUser, liveUser) ||
    hasTrustedIdentityMatch(hAsst, liveAsst) ||
    sharesToolCallIdentity(hAsst, liveAsst);

  // 2. Chronological order & time-proximity guard (applies even when hAsst.content is empty!).
  //    A remote assistant that finished well before the live user prompt was sent belongs to an earlier turn.
  if (!trustedSameTurn) {
    const hAsstEndAt = Math.max(hAsst.createdAt, hAsst.completedAt ?? hAsst.createdAt);
    if (liveUser.createdAt > hAsstEndAt + 2_000) return false;
    if (Math.abs(hUser.createdAt - liveUser.createdAt) > 10_000) return false;
  }

  // 3. Completed tool-result guard: empty text alone never proves an assistant message belongs to
  //    the active live turn. A remote assistant that already has completed tool output(s) is preserved
  //    unless trusted identity proves it is the exact same live turn.
  const hHasCompletedToolOutput = Boolean(
    hAsst.toolCalls?.some((tc) => Boolean(tc.output && tc.output.trim().length > 0)),
  );
  if (hHasCompletedToolOutput && !trustedSameTurn) {
    return false;
  }

  const hText = normalizeLineEndings(hAsst.content);
  const lText = normalizeLineEndings(liveAsst.content);
  // 4. Genuine in-flight tool-only / empty-text flushed chunk for the active live turn (e.g. H04-2).
  if (hText.length === 0) return true;
  return lText.length === 0 || lText.startsWith(hText) || hText.startsWith(lText);
}

function mergeDisjointSequences(
  hydrated: readonly SoloMessage[],
  live: readonly SoloMessage[],
): SoloMessage[] {
  if (live.length === 0) return [...hydrated];
  if (hydrated.length === 0) return [...live];

  // Case B0: Multi-message (>= 2) contiguous exact semantic alignment
  // (resilient to client/server clock skew across cold restart + remote transcript reconciliation).
  if (live.length >= 2 && hydrated.length >= 2) {
    // B0.1: Entire `live` sequence appears contiguously inside `hydrated`.
    // When repeated Q&A exists inside `hydrated`, pick the slice closest in timestamp to `live[0]`
    // (tie-breaking toward the latest slice) and splice `live` in place so every other turn is preserved.
    if (hydrated.length >= live.length) {
      let bestStart = -1;
      let bestDelta = Number.POSITIVE_INFINITY;
      for (let start = hydrated.length - live.length; start >= 0; start -= 1) {
        let allMatch = true;
        for (let j = 0; j < live.length; j += 1) {
          if (!isContentAlignedMessage(hydrated[start + j], live[j])) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          const delta = Math.abs(hydrated[start].createdAt - live[0].createdAt);
          if (bestStart === -1 || delta < bestDelta) {
            bestStart = start;
            bestDelta = delta;
          }
        }
      }
      if (bestStart >= 0) {
        return [
          ...hydrated.slice(0, bestStart),
          ...live,
          ...hydrated.slice(bestStart + live.length),
        ];
      }
    }

    // B0.2: Longest contiguous suffix of `hydrated` (len >= 2) matching prefix of `live`.
    const maxOverlap = Math.min(hydrated.length, live.length);
    for (let overlap = maxOverlap; overlap >= 2; overlap -= 1) {
      const start = hydrated.length - overlap;
      let allMatch = true;
      for (let j = 0; j < overlap; j += 1) {
        if (!isContentAlignedMessage(hydrated[start + j], live[j])) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        return [...hydrated.slice(0, start), ...live];
      }
    }
  }

  // Case B1: Exact 1-message boundary overlap at the very tail of `hydrated` (e.g. live[0] was just
  // flushed to remote while hydration was in flight). Never greedily consumes earlier repeated turns.
  const lastHydrated = hydrated[hydrated.length - 1];
  if (isMatchingFlushedMessage(lastHydrated, live[0])) {
    return [...hydrated.slice(0, -1), ...live];
  }

  // Case B2: In-flight live turn where remote already flushed `[liveUser, partialAssistant]` at the tail.
  if (
    hydrated.length >= 2 &&
    live.length >= 2 &&
    live[0].role === "user" &&
    live[1].role === "assistant" &&
    Boolean(live[1].streaming)
  ) {
    const hUser = hydrated[hydrated.length - 2];
    const hAsst = hydrated[hydrated.length - 1];
    if (
      isMatchingFlushedMessage(hUser, live[0]) &&
      isPartialAssistantOfLiveTurn(hUser, hAsst, live[0], live[1])
    ) {
      return [...hydrated.slice(0, -2), ...live];
    }
  }

  return [...hydrated, ...live];
}

/**
 * Non-destructively merges recovered historical turns with any locally present / live messages
 * (H04 / M-1 / Batch 9 S02 / Batch 9 Supplemental Task C):
 * - Case A (Trusted identity overlap — canonical `id` or server `remoteUuid` match): preserves
 *   transcript chronological order up through the last trusted anchor without allowing already-matched
 *   turns to swallow new repeated Q&A turns, then aligns only the unmatched tails via `mergeDisjointSequences`.
 * - Case B0 (Disjoint IDs, multi-message contiguous exact semantic alignment): aligns exact content
 *   (preserving internal spaces/newlines, attachments, tool events, and incomplete streaming replies)
 *   across client/server clock skew, supporting full match and suffix/prefix partial overlap.
 * - Case B1/B2 (Disjoint IDs, single-message tail or in-flight streaming turn fallback): matches only
 *   the exact boundary at the tail of `hydrated`, never scanning backwards to drop earlier turns.
 */
export function mergeHydratedHistoryWithLiveMessages(
  hydrated: readonly SoloMessage[],
  live: readonly SoloMessage[],
): SoloMessage[] {
  if (live.length === 0) return [...hydrated];
  if (hydrated.length === 0) return [...live];

  const liveById = new Map<string, number>();
  const liveByRemoteUuid = new Map<string, number[]>();
  for (let i = 0; i < live.length; i += 1) {
    const m = live[i];
    liveById.set(m.id, i);
    const uuid = normalizeRemoteUuid(m);
    if (uuid) {
      const key = `${m.role}:${uuid}`;
      const bucket = liveByRemoteUuid.get(key) ?? [];
      bucket.push(i);
      liveByRemoteUuid.set(key, bucket);
    }
  }

  // Case A: Trusted identity anchors (canonical `id` first, then `(role, remoteUuid)`).
  // Collect strictly monotonic `(hi, li)` anchor pairs and merge every inter-anchor gap
  // (prefix, middle, and tail) via `mergeDisjointSequences` so double reloads remain 100% idempotent
  // and already-matched turns never swallow newly appended repeated Q&A turns.
  const anchors: Array<{ hi: number; li: number }> = [];
  const consumedLiveIndices = new Set<number>();
  let minNextLi = 0;

  for (let hi = 0; hi < hydrated.length; hi += 1) {
    const h = hydrated[hi];
    let matchedLi: number | undefined;
    const byId = liveById.get(h.id);
    if (byId !== undefined && byId >= minNextLi && !consumedLiveIndices.has(byId)) {
      matchedLi = byId;
    } else {
      const uuid = normalizeRemoteUuid(h);
      if (uuid) {
        const candidates = liveByRemoteUuid.get(`${h.role}:${uuid}`);
        if (candidates) {
          matchedLi = candidates.find((idx) => idx >= minNextLi && !consumedLiveIndices.has(idx));
        }
      }
    }
    if (matchedLi !== undefined) {
      anchors.push({ hi, li: matchedLi });
      consumedLiveIndices.add(matchedLi);
      minNextLi = matchedLi + 1;
    }
  }

  if (anchors.length > 0) {
    const out: SoloMessage[] = [];
    let prevHi = 0;
    let prevLi = 0;

    for (const { hi, li } of anchors) {
      const hGap = hydrated.slice(prevHi, hi);
      const lGap = live.slice(prevLi, li);
      out.push(...mergeDisjointSequences(hGap, lGap));
      out.push(live[li]);
      prevHi = hi + 1;
      prevLi = li + 1;
    }

    const hTail = hydrated.slice(prevHi);
    const lTail = live.slice(prevLi);
    out.push(...mergeDisjointSequences(hTail, lTail));
    return out;
  }

  return mergeDisjointSequences(hydrated, live);
}
