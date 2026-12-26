/**
 * [INPUT]:  Issues in the order a list or board shows them, and the one that was pressed or is under the pointer.
 * [OUTPUT]: `openListedIssue`: the page of an issue, or a preview of it beside the list, whichever is preferred; with Shift the other one.
 *           `isPeeking`, `closePeek`; `peekPlace`: which issues are around the one previewed, `peekReserve`: the room its panel needs.
 * [POS]:    `src/state/`; the previewed issue is the open one (`activeIssueId`), so whatever opens an issue by itself opens its page.
 *           The panel is `features/team/IssuePeekPanel.tsx`. Upstream: `issues/peek.tsx`.
 */
import { computed, signal } from "nsh";
import { registerAccountResetHook } from "./app/coreSignals";
import { activeIssueId, openIssue } from "./appStore";
import { teamDevicePrefs } from "./teamP1Store";

export const PEEK_WIDTH = 520;
/** With less there is no room beside the panel worth scrolling to: it lies over the list. */
const MIN_HOST = 900;

const peekedIssueId = signal("");
/** By column, from the left; what is not a board is a single one. */
export const listedColumns = signal<readonly (readonly string[])[]>([]);
let listedColumnsGetter: (() => readonly (readonly string[])[]) | null = null;
/** Registers a reactive getter for the currently mounted issue list without writing a signal inside an effect. */
export function registerListedColumns(getter: () => readonly (readonly string[])[]): () => void {
  listedColumnsGetter = getter;
  return () => {
    if (listedColumnsGetter === getter) listedColumnsGetter = null;
  };
}
/** Under the pointer: the space bar previews it. */
export const pointedIssueId = signal("");
/** How wide the list is that the panel lies over. */
export const peekHostWidth = signal(0);
registerAccountResetHook(() => {
  peekedIssueId.set("");
  listedColumns.set([]);
  pointedIssueId.set("");
});

export const isPeeking = (): boolean => activeIssueId() !== "" && peekedIssueId() === activeIssueId();
export const peekReserve = (): number => (isPeeking() && peekHostWidth() >= MIN_HOST ? PEEK_WIDTH + 16 : 0);

export function closePeek(): void {
  if (isPeeking()) activeIssueId.set("");
  peekedIssueId.set("");
}

export function peekIssue(issueId: string): void {
  void openIssue(issueId);
  peekedIssueId.set(issueId);
}

/** Tells which issue the pointer is over. */
export const pointsAt = (issueId: string) => ({
  onMouseEnter: () => pointedIssueId.set(issueId),
  onMouseLeave: () => {
    if (pointedIssueId() === issueId) pointedIssueId.set("");
  },
});

/** From the preview to its page. */
export const openPeekedPage = (): void => peekedIssueId.set("");

export function openListedIssue(issueId: string, shift = false): void {
  const preferred = teamDevicePrefs().issueOpenMode === "peek";
  if (shift === preferred) {
    peekedIssueId.set("");
    void openIssue(issueId);
  } else if (shift && isPeeking() && activeIssueId() === issueId) closePeek();
  else peekIssue(issueId);
}

export interface PeekPlace {
  at: number;
  of: number;
  previous: string | null;
  next: string | null;
  left: string | null;
  right: string | null;
}

/** Left and right: the same row of the nearest column that has issues, or its last one. */
export function placeIn(columns: readonly (readonly string[])[], issueId: string): PeekPlace | null {
  const own = columns.findIndex((column) => column.includes(issueId));
  if (own < 0) return null;
  const column = columns[own]!;
  const at = column.indexOf(issueId);
  const across = (others: readonly (readonly string[])[]): string | null => {
    const nearest = others.find((other) => other.length > 0);
    return nearest ? nearest[Math.min(at, nearest.length - 1)]! : null;
  };
  return { at: at + 1, of: column.length, previous: column[at - 1] ?? null, next: column[at + 1] ?? null, left: across(columns.slice(0, own).reverse()), right: across(columns.slice(own + 1)) };
}

export const peekPlace = computed(() =>
  isPeeking() ? placeIn(listedColumnsGetter ? listedColumnsGetter() : listedColumns(), activeIssueId()) : null,
);
