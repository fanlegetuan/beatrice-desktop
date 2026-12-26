/**
 * [INPUT]:  Active session/streaming/error/approval/plan/goal state from `coreSignals` & `soloInteractionStore`, plus `unreadDoneSessionIds` from `railPanelStore`.
 * [OUTPUT]: `computeLiveSessionLampSignals`: single-source-of-truth live lamp signals shared by `SidebarShell`, `SidebarRail`, `RailPanelHost`, and `trayPanelStore`.
 * [POS]:    `src/state/` (L4), decoupling live lamp computation from `RailPanelHost.tsx` so `RailPanelHost` can be lazy-split cleanly.
 */
import { computed } from "nsh";
import {
  activeSessionId,
  activeStreamingSessionIds,
  isStreaming,
  listedSessions,
  pendingApprovalSessionIds,
} from "./app/coreSignals";
import { liveErrorBySession } from "./chatBannersStore";
import { unreadDoneSessionIds, type SessionLampSignals } from "./railPanelStore";
import { pendingPlanBySession } from "./soloInteractionStore";
import { lastTextOf } from "./messageStore";

const liveSessionLampSignals = computed<SessionLampSignals>(() => {
  const running = new Set<string>();
  const errors = new Set<string>();
  const awaiting = new Set<string>(pendingApprovalSessionIds());
  const done = new Set<string>(unreadDoneSessionIds());

  const activeId = activeSessionId();
  if (isStreaming() && activeId) {
    running.add(activeId);
  }
  const activeStreaming = activeStreamingSessionIds();
  for (const sid of Object.keys(activeStreaming)) {
    if (activeStreaming[sid]) running.add(sid);
  }

  const liveErrs = liveErrorBySession();
  for (const [sid, err] of Object.entries(liveErrs)) {
    if (err) errors.add(sid);
  }

  const pendingPlans = pendingPlanBySession();
  for (const [sid, plan] of Object.entries(pendingPlans)) {
    if (plan) awaiting.add(sid);
  }

  for (const s of listedSessions()) {
    if (s.archived) continue;
    if (s.goal?.status === "active") running.add(s.id);
    if (s.goal?.status === "blocked") awaiting.add(s.id);
  }

  return {
    runningSessionIds: running,
    errorSessionIds: errors,
    awaitingSessionIds: awaiting,
    unreadDoneSessionIds: done,
  };
});

/** Compute live single-source-of-truth lamp signals shared by SidebarRail, RailPanelHost, and trayPanelStore. */
export function computeLiveSessionLampSignals(): SessionLampSignals {
  return liveSessionLampSignals();
}

export function sessionPreviewSnippet(sessionId: string): string | null {
  return lastTextOf(sessionId).replace(/\s+/g, " ").trim().slice(0, 180) || null;
}
