/**
 * INPUT:  Solo sidebar search query, sessions, loaded messages, and user filter/sort selections.
 * OUTPUT: Zero-cycle leaf store owning independent Solo sidebar search options (sort, status,
 *         agent, last-activity, projects) decoupled from normal-list `showArchivedSessions`,
 *         plus Electron-exact `fuzzyTitleMatch` and relevance/activity ranking (`DIFF-004`).
 * POS:    Domain leaf store (`src/state/`), imported by `workspaceActions.ts`, `SoloSidebarContent.tsx`,
 *         `SidebarTopNav.tsx`, `shortcuts.ts`, and `coreSignals.ts`.
 */
import { signal } from "nsh";
import { windowSignal } from "./windowState";
import type { SoloMessage, SoloSessionItem } from "../transport/types";

export type SidebarSearchSortBy = "relevance" | "activityDesc" | "activityAsc";
export type SidebarSearchStatusFilter = "all" | "active" | "archived";
export type SidebarSearchAgentFilter = "all" | "claude-code" | "codex";
export type SidebarSearchLastActivityFilter = "all" | "1d" | "3d" | "7d" | "30d";
export type SidebarSearchProjectSelection = "all" | string[];

export interface SidebarSearchFilterState {
  status: SidebarSearchStatusFilter;
  agent: SidebarSearchAgentFilter;
  lastActivity: SidebarSearchLastActivityFilter;
  projects: SidebarSearchProjectSelection;
}

export interface FuzzyTitleMatch {
  score: number;
  indices: number[];
}

export interface SidebarSearchMatchResult {
  matchKind: "both" | "title" | "content";
  rankScore: number;
  titleScore: number | null;
  titleIndices: number[];
}

export interface SidebarSearchContentHit {
  messageId: string;
  role: "user" | "assistant";
  preview: string;
  createdAt?: number | string;
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_ACTIVITY_DAYS: Record<Exclude<SidebarSearchLastActivityFilter, "all">, number> = {
  "1d": 1,
  "3d": 3,
  "7d": 7,
  "30d": 30,
};

const BONUS_WORD_BOUNDARY = 15;
const BONUS_CONSECUTIVE = 20;
const BONUS_EXACT_CASE = 1;
const BONUS_TRUE_PREFIX = 2;
const NON_LETTER_NUMBER_RE = /[^\p{L}\p{N}]/u;

/** Independent sidebar search sort order (never mutates normal sidebar order). */
export const sidebarSearchSortBy = signal<SidebarSearchSortBy>("relevance");
/** Independent sidebar search status filter (defaults to `"all"`, including archived, matching Electron). */
export const sidebarSearchStatusFilter = signal<SidebarSearchStatusFilter>("all");
/** Independent sidebar search engine/agent filter (AWB-safe: `"all" | "claude-code" | "codex"`). */
export const sidebarSearchAgentFilter = signal<SidebarSearchAgentFilter>("all");
/** Independent sidebar search last-activity window filter. */
export const sidebarSearchLastActivityFilter = signal<SidebarSearchLastActivityFilter>("all");
/** Independent sidebar search project filter (`"all"` or list of workspace IDs). */
export const sidebarSearchProjectSelection = signal<SidebarSearchProjectSelection>("all");
/** Reactive popover open state so SidebarTopNav keeps search bar chrome expanded while menu is open. */
export const sidebarSearchMenuOpen = windowSignal(false);

export function currentSidebarSearchFilters(): SidebarSearchFilterState {
  return {
    status: sidebarSearchStatusFilter(),
    agent: sidebarSearchAgentFilter(),
    lastActivity: sidebarSearchLastActivityFilter(),
    projects: sidebarSearchProjectSelection(),
  };
}

/** Number of active non-default search filters (excludes `sortBy`, matching Electron `ConversationSearchBox.tsx:255-262`). */
export function sidebarSearchActiveFilterCount(filters: SidebarSearchFilterState = currentSidebarSearchFilters()): number {
  let count = 0;
  if (filters.status !== "all") count += 1;
  if (filters.agent !== "all") count += 1;
  if (filters.lastActivity !== "all") count += 1;
  if (filters.projects !== "all" && filters.projects.length > 0) count += 1;
  return count;
}

/** Toggles a workspace ID in `sidebarSearchProjectSelection`, mirroring Electron `nextProjectSelection`. */
export function toggleSidebarSearchProject(workspaceId: string): void {
  const prev = sidebarSearchProjectSelection();
  if (prev === "all") {
    sidebarSearchProjectSelection.set([workspaceId]);
    return;
  }
  if (prev.includes(workspaceId)) {
    const next = prev.filter((id) => id !== workspaceId);
    sidebarSearchProjectSelection.set(next.length > 0 ? next : "all");
    return;
  }
  sidebarSearchProjectSelection.set([...prev, workspaceId]);
}

/** Resets all search filters back to default (`"all"`) without touching normal-list `showArchivedSessions`. */
export function resetSidebarSearchFilters(): void {
  sidebarSearchStatusFilter.set("all");
  sidebarSearchAgentFilter.set("all");
  sidebarSearchLastActivityFilter.set("all");
  sidebarSearchProjectSelection.set("all");
}

/** Full reset called on account switch / sign-out. */
export function resetSidebarSearchState(): void {
  resetSidebarSearchFilters();
  sidebarSearchSortBy.set("relevance");
  sidebarSearchMenuOpen.set(false);
}

function isWordBoundary(text: string, index: number): boolean {
  if (index === 0) return true;
  if (NON_LETTER_NUMBER_RE.test(text[index - 1])) return true;
  const prev = text.charCodeAt(index - 1);
  const curr = text.charCodeAt(index);
  return prev >= 97 && prev <= 122 && curr >= 65 && curr <= 90;
}

/**
 * Exact 1:1 port of upstream Electron `main/localDb/conversationSearch.pure.ts:33-71`:
 * ordered case-insensitive fuzzy title subsequence matcher with word-boundary, consecutive,
 * exact-case, prefix, and shorter-title bonuses.
 */
export function fuzzyTitleMatch(title: string, query: string): FuzzyTitleMatch | null {
  const trimmed = query.trim();
  if (!trimmed) return { score: 0, indices: [] };
  if (!title) return null;

  const tLower = title.toLowerCase();
  const qLower = trimmed.toLowerCase();
  const tLen = title.length;
  const qLen = trimmed.length;
  if (qLen > tLen) return null;

  const indices: number[] = [];
  let score = 0;
  let lastMatchIdx = -2;
  let ti = 0;

  for (let qi = 0; qi < qLen; qi += 1) {
    const qc = qLower.charCodeAt(qi);
    while (ti < tLen && tLower.charCodeAt(ti) !== qc) ti += 1;
    if (ti >= tLen) return null;

    indices.push(ti);
    let chScore = 1;
    const consecutive = ti === lastMatchIdx + 1;
    if (consecutive) chScore += BONUS_CONSECUTIVE;
    else if (isWordBoundary(title, ti)) chScore += BONUS_WORD_BOUNDARY;
    if (title.charCodeAt(ti) === trimmed.charCodeAt(qi)) chScore += BONUS_EXACT_CASE;
    if (qi === 0) {
      chScore *= 2;
      if (ti === 0) chScore += BONUS_TRUE_PREFIX;
    }
    score += chScore;
    lastMatchIdx = ti;
    ti += 1;
  }

  score += 16 / (tLen + 16);
  return { score, indices };
}

/**
 * Visible loaded message body substring match (strictly case-insensitive contiguous substring,
 * never applying title subsequence matching to bodies; skips unloaded remote transcripts and
 * client-prepended `[附件: ...]` prefixes via `userPromptText`).
 */
export function hasLoadedBodySubstringMatch(
  messages: readonly SoloMessage[] | undefined,
  rawQuery: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q || !messages || messages.length === 0) return false;
  for (const msg of messages) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const visible = msg.userPromptText !== undefined ? msg.userPromptText : msg.content;
    if (visible && visible.toLowerCase().includes(q)) return true;
  }
  return false;
}

/**
 * Extracts per-message content hit previews for loaded Solo messages matching `rawQuery`
 * (newest first, centered around the first keyword hit, matching Electron `SearchHitRow`).
 */
export function collectSidebarSearchContentHits(
  messages: readonly SoloMessage[] | undefined,
  rawQuery: string,
  maxPreviewLen = 110,
): SidebarSearchContentHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q || !messages || messages.length === 0) return [];
  const hits: SidebarSearchContentHit[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const raw = (msg.userPromptText !== undefined ? msg.userPromptText : msg.content) || "";
    const flat = raw.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    const idx = flat.toLowerCase().indexOf(q);
    if (idx < 0) continue;
    let preview = flat;
    if (flat.length > maxPreviewLen) {
      const lead = Math.max(0, idx - 26);
      const end = Math.min(flat.length, lead + maxPreviewLen);
      preview = `${lead > 0 ? "..." : ""}${flat.slice(lead, end)}${end < flat.length ? "..." : ""}`;
    }
    hits.push({
      messageId: msg.id,
      role: msg.role,
      preview,
      createdAt: msg.createdAt,
    });
  }
  return hits;
}

/** Splits a title string into contiguous highlighted/unhighlighted spans from `fuzzyTitleMatch` indices. */
export function buildTitleHighlightSegments(
  title: string,
  indices: readonly number[],
): HighlightSegment[] {
  if (!title) return [];
  if (!indices || indices.length === 0) return [{ text: title, highlighted: false }];
  const indexSet = new Set(indices);
  const out: HighlightSegment[] = [];
  let cursor = 0;
  while (cursor < title.length) {
    const highlighted = indexSet.has(cursor);
    let end = cursor + 1;
    while (end < title.length && indexSet.has(end) === highlighted) end += 1;
    out.push({ text: title.slice(cursor, end), highlighted });
    cursor = end;
  }
  return out;
}

/** Splits preview text into case-insensitive keyword highlight spans (mirroring Electron `renderKeywordHighlights`). */
export function buildKeywordHighlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  if (!text) return [];
  const trimmed = rawQuery.trim();
  if (!trimmed) return [{ text, highlighted: false }];
  const tokens = [...new Set(trimmed.match(/[\p{L}\p{N}]+/gu) ?? [trimmed])]
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 0)
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return [{ text, highlighted: false }];
  const lower = text.toLowerCase();
  const ranges: Array<{ start: number; end: number }> = [];
  for (const tok of tokens) {
    const lt = tok.toLowerCase();
    let pos = lower.indexOf(lt);
    while (pos >= 0) {
      const next = { start: pos, end: pos + tok.length };
      if (!ranges.some((r) => r.start < next.end && next.start < r.end)) {
        ranges.push(next);
      }
      pos = lower.indexOf(lt, pos + lt.length);
    }
  }
  if (ranges.length === 0) return [{ text, highlighted: false }];
  ranges.sort((a, b) => a.start - b.start);
  const out: HighlightSegment[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) out.push({ text: text.slice(cursor, r.start), highlighted: false });
    out.push({ text: text.slice(r.start, r.end), highlighted: true });
    cursor = r.end;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), highlighted: false });
  return out;
}

export function sessionPassesSidebarSearchFilters(
  session: SoloSessionItem,
  filters: SidebarSearchFilterState = currentSidebarSearchFilters(),
  nowMs: number = Date.now(),
): boolean {
  if (filters.status === "active" && session.archived) return false;
  if (filters.status === "archived" && !session.archived) return false;
  if (filters.agent !== "all" && session.engine !== filters.agent) return false;
  if (filters.projects !== "all" && filters.projects.length > 0 && !filters.projects.includes(session.workspaceId)) {
    return false;
  }
  if (filters.lastActivity !== "all") {
    const cutoff = nowMs - LAST_ACTIVITY_DAYS[filters.lastActivity] * DAY_MS;
    if ((session.updatedAt ?? 0) < cutoff) return false;
  }
  return true;
}

/**
 * Evaluates a Solo session against the search query and independent search filters.
 * Returns null if filtered out or neither title (`fuzzyTitleMatch`) nor loaded body matches.
 */
export function evaluateSidebarSearchSession(
  session: SoloSessionItem,
  messages: readonly SoloMessage[] | undefined,
  rawQuery: string,
  filters: SidebarSearchFilterState = currentSidebarSearchFilters(),
  nowMs: number = Date.now(),
): SidebarSearchMatchResult | null {
  if (!sessionPassesSidebarSearchFilters(session, filters, nowMs)) return null;
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      matchKind: "title",
      rankScore: 0,
      titleScore: 0,
      titleIndices: [],
    };
  }
  const titleMatch = fuzzyTitleMatch(session.title, trimmed);
  const bodyMatched = hasLoadedBodySubstringMatch(messages, trimmed);
  if (!titleMatch && !bodyMatched) return null;
  if (titleMatch && bodyMatched) {
    return {
      matchKind: "both",
      rankScore: 2_050_000 + titleMatch.score * 100,
      titleScore: titleMatch.score,
      titleIndices: titleMatch.indices,
    };
  }
  if (titleMatch) {
    return {
      matchKind: "title",
      rankScore: 2_000_000 + titleMatch.score * 100,
      titleScore: titleMatch.score,
      titleIndices: titleMatch.indices,
    };
  }
  return {
    matchKind: "content",
    rankScore: 1_000_000,
    titleScore: null,
    titleIndices: [],
  };
}

function compareByRelevance(
  a: { session: SoloSessionItem; match: SidebarSearchMatchResult },
  b: { session: SoloSessionItem; match: SidebarSearchMatchResult },
): number {
  const groupA = a.match.matchKind === "title" || a.match.matchKind === "both" ? 1 : 0;
  const groupB = b.match.matchKind === "title" || b.match.matchKind === "both" ? 1 : 0;
  return (
    groupB - groupA ||
    b.match.rankScore - a.match.rankScore ||
    (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0) ||
    a.session.id.localeCompare(b.session.id)
  );
}

/** Comparator matching Electron `sortConversationSearchResults` (`relevance` | `activityDesc` | `activityAsc`). */
export function compareSidebarSearchEntries(
  a: { session: SoloSessionItem; match: SidebarSearchMatchResult },
  b: { session: SoloSessionItem; match: SidebarSearchMatchResult },
  sortBy: SidebarSearchSortBy = sidebarSearchSortBy(),
): number {
  if (sortBy === "activityDesc") {
    return (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0) || compareByRelevance(a, b);
  }
  if (sortBy === "activityAsc") {
    return (a.session.updatedAt ?? 0) - (b.session.updatedAt ?? 0) || compareByRelevance(a, b);
  }
  return compareByRelevance(a, b);
}
