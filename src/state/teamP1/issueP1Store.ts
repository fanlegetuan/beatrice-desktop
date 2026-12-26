import { signal } from "nsh";
import { reportSilentError } from "../../utils/diagnostics";
import type { RefreshTokenFn } from "../../transport/nodeClient";
import {
  buildBlockedOnPatchBody,
  createSavedIssueView,
  deleteSavedIssueView,
  fetchIssueDeliverables,
  fetchIssueDuplicates,
  fetchIssueTimeline,
  fetchSavedIssueViews,
  markIssueDuplicate,
  patchIssueBlockedOn,
  resolveCommentThread,
  toggleCommentReaction,
  updateSavedIssueView,
  type IssueDeliverableFile,
  type IssueTimelineEntry,
  type SavedIssueViewRecord,
} from "../../transport/teamP1Client";
import type { AwbSessionCredentials, ConnectionMode } from "../../transport/types";
import { orNothing } from "../orNothing";

export const issueTimelineByIssue = signal<Record<string, IssueTimelineEntry[]>>({});
/** Cursor of the next older timeline page; `null` once the first entry is loaded. */
export const issueTimelineCursorByIssue = signal<Record<string, string | null>>({});
export const issueDeliverablesByIssue = signal<Record<string, IssueDeliverableFile[]>>({});
export const issueDuplicatesByIssue = signal<
  Record<
    string,
    {
      duplicate_of: { id: string; identifier: string; title: string } | null;
      duplicates: Array<{ id: string; identifier: string; title: string }>;
    }
  >
>({});
export const savedIssueViews = signal<SavedIssueViewRecord[]>([]);
export const requestedSavedViewId = signal<string | null>(null);
export const ganttZoomLevel = signal<"day" | "week" | "month">("week");

// Item 11 Signals

export function resetIssueP1State(): void {
  issueTimelineByIssue.set({});
  issueTimelineCursorByIssue.set({});
  issueDeliverablesByIssue.set({});
  issueDuplicatesByIssue.set({});
  savedIssueViews.set([]);
  requestedSavedViewId.set(null);
  ganttZoomLevel.set("week");
}

export function seedDemoIssueP1State(): void {
  savedIssueViews.set([]);
  requestedSavedViewId.set(null);
  ganttZoomLevel.set("week");
}

// Actions — Item 10
// ---------------------------------------------------------------------------

export async function loadIssueP1DetailsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo") {
    if (!issueTimelineByIssue()[issueId]) {
      issueTimelineByIssue.set({
        ...issueTimelineByIssue(),
        [issueId]: [
          {
            type: "activity",
            id: `act-${issueId}-1`,
            actor_type: "member",
            actor_id: "user-1",
            action: "created",
            created_at: "2h ago",
          },
          {
            type: "activity",
            id: `act-${issueId}-2`,
            actor_type: "employee",
            actor_id: "emp-1",
            action: "workflow_handoff",
            details: { to_status: "in_progress" },
            created_at: "1h ago",
          },
          {
            type: "comment",
            id: `cmt-tl-${issueId}-1`,
            author_type: "employee",
            author_id: "emp-1",
            content: "Completed wire-contract verification and attached updated deliverable bundle.",
            reactions: [{ emoji: "👍", count: 2, reacted: true }],
            created_at: "25m ago",
          },
        ],
      });
    }
    if (!issueDeliverablesByIssue()[issueId]) {
      issueDeliverablesByIssue.set({
        ...issueDeliverablesByIssue(),
        [issueId]: [
          {
            key: "parity-report.md",
            latest: {
              id: `att-${issueId}-1`,
              filename: "parity-report.md",
              content_type: "text/markdown",
              size_bytes: 5420,
              created_at: "25m ago",
            },
            versions: [{ id: "v1" }, { id: "v2" }],
            has_thumbnail: false,
          },
        ],
      });
    }
    if (!issueDuplicatesByIssue()[issueId]) {
      issueDuplicatesByIssue.set({
        ...issueDuplicatesByIssue(),
        [issueId]: { duplicate_of: null, duplicates: [] },
      });
    }
    return;
  }
  if (!creds) return;
  const [timelineRes, deliverables, duplicates] = await Promise.all([
    fetchIssueTimeline(creds, issueId, undefined, refreshToken).catch((err) => {
      reportSilentError("team.issueTimeline", err);
      return null;
    }),
    orNothing(fetchIssueDeliverables(creds, issueId, refreshToken), "team.issueDeliverables"),
    orNothing(fetchIssueDuplicates(creds, issueId, refreshToken), "team.issueDuplicates"),
  ]);
  if (timelineRes) {
    // A live refresh re-reads only the newest page; keep the older pages the user already opened.
    const older = olderTimelineEntries(issueTimelineByIssue()[issueId] ?? [], timelineRes);
    issueTimelineByIssue.set({ ...issueTimelineByIssue(), [issueId]: [...older, ...timelineRes.entries] });
    if (older.length === 0) {
      issueTimelineCursorByIssue.set({ ...issueTimelineCursorByIssue(), [issueId]: timelineRes.next_cursor });
    }
  }
  if (deliverables) issueDeliverablesByIssue.set({ ...issueDeliverablesByIssue(), [issueId]: deliverables });
  if (duplicates) issueDuplicatesByIssue.set({ ...issueDuplicatesByIssue(), [issueId]: duplicates });
}

type TimelinePage = { entries: IssueTimelineEntry[]; next_cursor: string | null };

/** Loaded entries that precede a freshly read newest page. Empty when that page is the whole timeline. */
function olderTimelineEntries(loaded: readonly IssueTimelineEntry[], page: TimelinePage): IssueTimelineEntry[] {
  if (!page.next_cursor) return [];
  // The page may also carry older thread roots for context, so activities mark where it starts.
  const pageIds = new Set(page.entries.map((e) => e.id));
  const boundary = loaded.findIndex((e) => e.type === "activity" && pageIds.has(e.id));
  return boundary <= 0 ? [] : loaded.slice(0, boundary).filter((e) => !pageIds.has(e.id));
}

export async function loadOlderIssueTimelineAction(
  creds: AwbSessionCredentials,
  issueId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const cursor = issueTimelineCursorByIssue()[issueId];
  if (!cursor) return;
  const page = await fetchIssueTimeline(creds, issueId, cursor, refreshToken);
  if (issueTimelineCursorByIssue()[issueId] !== cursor) return;
  const loaded = issueTimelineByIssue()[issueId] ?? [];
  const loadedIds = new Set(loaded.map((e) => e.id));
  issueTimelineByIssue.set({
    ...issueTimelineByIssue(),
    [issueId]: [...page.entries.filter((e) => !loadedIds.has(e.id)), ...loaded],
  });
  issueTimelineCursorByIssue.set({ ...issueTimelineCursorByIssue(), [issueId]: page.next_cursor });
}

export async function resolveOrReactTimelineComment(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  commentId: string,
  action: { kind: "resolve"; reopen: boolean } | { kind: "react"; emoji: string; remove: boolean },
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    if (action.kind === "resolve") {
      await resolveCommentThread(creds, commentId, action.reopen, refreshToken);
    } else {
      await toggleCommentReaction(creds, commentId, action.emoji, action.remove, refreshToken);
    }
  }
  const current = issueTimelineByIssue()[issueId] ?? [];
  issueTimelineByIssue.set({
    ...issueTimelineByIssue(),
    [issueId]: current.map((e) => {
      if (e.id !== commentId) return e;
      if (action.kind === "resolve") {
        return { ...e, resolved_at: action.reopen ? null : new Date().toISOString() };
      }
      const list = (e.reactions ?? []).map((r) => ({ ...r }));
      const hitIdx = list.findIndex((r) => r.emoji === action.emoji);
      if (hitIdx >= 0) {
        const hit = list[hitIdx];
        list[hitIdx] = {
          ...hit,
          count: Math.max(0, hit.count + (action.remove ? -1 : 1)),
          reacted: !action.remove,
        };
      } else if (!action.remove) {
        list.push({ emoji: action.emoji, count: 1, reacted: true });
      }
      return { ...e, reactions: list.filter((r) => r.count > 0) };
    }),
  });
}

export async function setIssueBlockedOnAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  input: Parameters<typeof buildBlockedOnPatchBody>[0],
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  const body = buildBlockedOnPatchBody(input);
  if (mode === "real" && creds) {
    await patchIssueBlockedOn(creds, issueId, body, refreshToken);
  }
}

export async function markIssueDuplicateAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  issueId: string,
  targetId: string | null,
  expectedRevision: number,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    await markIssueDuplicate(creds, issueId, targetId, expectedRevision, refreshToken);
  }
  const cur = issueDuplicatesByIssue()[issueId] ?? { duplicate_of: null, duplicates: [] };
  issueDuplicatesByIssue.set({
    ...issueDuplicatesByIssue(),
    [issueId]: {
      ...cur,
      duplicate_of: targetId ? { id: targetId, identifier: targetId, title: `Duplicate of ${targetId}` } : null,
    },
  });
}

let savedViewsRun = 0;
let savedViewsSpaceId = "";

export async function loadSavedViewsAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "demo" || !creds) return;
  const run = ++savedViewsRun;
  const views = await orNothing(fetchSavedIssueViews(creds, spaceId, refreshToken), "team.savedViews");
  if (run !== savedViewsRun) return;
  if (views || savedViewsSpaceId !== spaceId) savedIssueViews.set(views ?? []);
  savedViewsSpaceId = spaceId;
}

export async function createSavedViewAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  spaceId: string,
  name: string,
  shared: boolean,
  config: Record<string, unknown>,
  refreshToken?: RefreshTokenFn,
): Promise<SavedIssueViewRecord | null> {
  const clean = name.trim().slice(0, 80);
  if (!clean) return null;
  if (mode === "real" && creds) {
    const created = await createSavedIssueView(creds, spaceId, { name: clean, shared, config }, refreshToken);
    savedIssueViews.set([...savedIssueViews(), created]);
    return created;
  }
  const created: SavedIssueViewRecord = {
    id: `sv-${Date.now()}`,
    space_id: spaceId,
    name: clean,
    shared,
    config,
    position: savedIssueViews().length,
    revision: 1,
  };
  savedIssueViews.set([...savedIssueViews(), created]);
  return created;
}

/** In their order, as the server lists them. */
function putSavedView(view: SavedIssueViewRecord): void {
  savedIssueViews.set(savedIssueViews().map((other) => (other.id === view.id ? view : other)).sort((a, b) => a.position - b.position));
}

export async function updateSavedViewAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  view: SavedIssueViewRecord,
  patch: { name?: string; shared?: boolean; config?: Record<string, unknown>; position?: number },
  refreshToken?: RefreshTokenFn,
): Promise<SavedIssueViewRecord> {
  if (mode === "real" && creds) {
    const updated = await updateSavedIssueView(
      creds,
      view.id,
      { ...patch, expected_revision: view.revision },
      refreshToken,
    );
    putSavedView(updated);
    return updated;
  }
  const next: SavedIssueViewRecord = {
    ...view,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.shared !== undefined ? { shared: patch.shared } : {}),
    ...(patch.config !== undefined ? { config: patch.config } : {}),
    ...(patch.position !== undefined ? { position: patch.position } : {}),
    revision: view.revision + 1,
  };
  putSavedView(next);
  return next;
}

export async function deleteSavedViewAction(
  mode: ConnectionMode,
  creds: AwbSessionCredentials | null,
  viewId: string,
  refreshToken?: RefreshTokenFn,
): Promise<void> {
  if (mode === "real" && creds) {
    await deleteSavedIssueView(creds, viewId, refreshToken);
  }
  savedIssueViews.set(savedIssueViews().filter((v) => v.id !== viewId));
}

// ---------------------------------------------------------------------------
