/**
 * Solo idle-task auto-archive sweep action (M5 Batch 2).
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/hooks/useSoloIdleArchive.ts`
 *   - `client/apps/desktop/src/main/localDb/soloIdleArchive.ts`
 */
import { unreadDoneSessionIds } from "../railPanelStore";
import {
  findIdleSoloSessionIdsToArchive,
  soloIdleArchiveDays,
} from "../settingsAppearanceSoloModel";
import { queuedMessagesBySession } from "../soloInteractionStore";
import { isTaskOpen } from "../openTask";
import { hasUserMessage, loadedMessages } from "../messageStore";
import {
  activeStreamingSessionIds,
  listedSessions,
  sessions,
  syncRealPersistence,
} from "./coreSignals";

/**
 * Archives eligible Solo sessions idle longer than `soloIdleArchiveDays`.
 * Strictly protects: active/viewed, streaming, unread-done, pinned, worktree,
 * incomplete-goal, queued-input, and zero-user-message sessions.
 */
export function sweepIdleSoloSessionsAction(nowMs = Date.now()): string[] {
  const days = soloIdleArchiveDays();
  if (!days) return [];
  const protectedIds = new Set<string>(unreadDoneSessionIds());
  for (const { id } of sessions()) if (isTaskOpen(id) || activeStreamingSessionIds()[id]) protectedIds.add(id);

  const queuedSessionIds = new Set<string>();
  for (const [sid, list] of Object.entries(queuedMessagesBySession())) {
    if (list.length > 0) queuedSessionIds.add(sid);
  }

  const sessionsWithUserMessage = new Set<string>();
  for (const { id } of listedSessions()) {
    if (hasUserMessage(id)) sessionsWithUserMessage.add(id);
    if (loadedMessages(id)?.some((message) => message.streaming)) protectedIds.add(id);
  }

  const idsToArchive = findIdleSoloSessionIdsToArchive(
    listedSessions(),
    days,
    { protectedIds, queuedSessionIds, sessionsWithUserMessage },
    nowMs,
  );
  if (idsToArchive.length === 0) return [];
  const archiveSet = new Set(idsToArchive);
  sessions.set(
    sessions().map((s) => (archiveSet.has(s.id) ? { ...s, archived: true } : s)),
  );
  syncRealPersistence();
  return idsToArchive;
}
