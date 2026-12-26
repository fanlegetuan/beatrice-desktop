/**
 * [INPUT]:  Host messages (`start`, `stop`, `switch`) driving `RunningStatusBar` streaming state.
 * [OUTPUT]: Minimal mounted harness for `runningStatusFade.test.ts`.
 * [POS]:    `src/protocol/fixtures/`.
 */
import { View, batch, host, mount, signal } from "nsh";
import { RunningStatusBar } from "../../features/solo/RunningStatusBar";
import {
  activeSessionId,
  activeStreamingSessionIds,
  streamingPhaseBySession,
  streamingStartedAtBySession,
  streamingTokenCount,
} from "../../state/appStore";

const currentSession = signal("s1");

host.on("start", (payload: unknown) => {
  const { sid = "s1", elapsedMs = 8000, tokens = 2 } = (payload ?? {}) as {
    sid?: string;
    elapsedMs?: number;
    tokens?: number;
  };
  batch(() => {
    currentSession.set(sid);
    activeSessionId.set(sid);
    streamingStartedAtBySession.set({ [sid]: Date.now() - elapsedMs });
    streamingPhaseBySession.set({ [sid]: { kind: "generating" } });
    streamingTokenCount.set(tokens);
    activeStreamingSessionIds.set({ [sid]: true });
  });
});

host.on("stop", () => {
  batch(() => {
    activeStreamingSessionIds.set({});
    streamingStartedAtBySession.set({});
    streamingPhaseBySession.set({});
    streamingTokenCount.set(0);
  });
});

host.on("switch", (payload: unknown) => {
  const { sid = "s2" } = (payload ?? {}) as { sid?: string };
  batch(() => {
    currentSession.set(sid);
    activeSessionId.set(sid);
  });
});

mount(() => (
  <View style={{ flex: 1, padding: 16 }}>
    <RunningStatusBar sessionId={currentSession} />
  </View>
));
