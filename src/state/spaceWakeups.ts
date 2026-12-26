/**
 * [INPUT]:  The open team space.
 * [OUTPUT]: `wakeupCueOf`: what an issue waits for, or that its rules were paused; `keepWakeupCues` loads them while a list of issues is shown, again
 *           after each change of a rule.
 * [POS]:    `src/state/`. Upstream: `useWakeupCues` in `wakeups/WakeupCardCue.tsx`.
 */
import { effect, signal, untracked } from "nsh";
import { fetchWakeupCues, type WakeupCues, type WakeupPreview } from "../transport/team/wakeupCuesApi";
import { registerAccountResetHook } from "./app/coreSignals";
import { activeSpaceId, connectionMode, credentials, refreshCurrentCredentials } from "./appStore";
import { reportSilentError } from "./diagnosticsStore";
import { wakeupsRefreshRev } from "./teamStore";

const NONE: WakeupCues & { spaceId: string } = { spaceId: "", waiting: {}, paused: new Set() };
export const wakeupCues = signal(NONE);
registerAccountResetHook(() => wakeupCues.set(NONE));

export type WakeupCue = { kind: "waiting"; count: number; previews: WakeupPreview[] } | { kind: "paused" };

export function wakeupCueOf(issueId: string): WakeupCue | null {
  const { waiting, paused } = wakeupCues();
  const summary = waiting[issueId];
  if (summary) return { kind: "waiting", ...summary };
  return paused.has(issueId) ? { kind: "paused" } : null;
}

/** For a component that shows issues: lasts as long as it does. */
export function keepWakeupCues(): void {
  let turn = 0;
  effect(() => {
    const [spaceId, creds] = [activeSpaceId(), credentials()];
    void wakeupsRefreshRev();
    if (connectionMode() !== "real" || !creds || !spaceId) return;
    const mine = ++turn;
    untracked(() => {
      if (wakeupCues().spaceId !== spaceId) wakeupCues.set(NONE);
      return fetchWakeupCues(creds, spaceId, refreshCurrentCredentials).then(
        (cues) => {
          if (mine === turn && activeSpaceId() === spaceId) wakeupCues.set({ spaceId, ...cues });
        },
        (err) => reportSilentError("team.wakeupCues", err),
      );
    });
    return () => void (turn += 1);
  });
}
