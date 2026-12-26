/**
 * [INPUT]:  A session's streaming phase, start time and measured speed.
 * [OUTPUT]: The line above a composer while a turn runs: what it is doing (with cadenced breathing fade
 *           matching Electron `status-shimmer`), for how long, and how fast; lingers 1s and fades out over
 *           400ms when the turn finishes.
 * [POS]:    `src/features/solo/`, shared by the main conversation and side chats.
 *           Upstream: `RunningStatusBar` in `CCAgentSessionView.tsx`.
 */
import { Text, View, batch, cleanup, createMotion, effect, linkedSignal, reduceMotion, untracked, type Signal } from "nsh";
import { Icon } from "../../components/Icon";
import { toolStatus } from "../../components/chat/runStatus";
import { tr, trVars } from "../../i18n";
import {
  activeSessionId,
  activeStreamingSessionIds,
  credentials,
  streamingPhaseBySession,
  streamingStartedAtBySession,
  streamingTokenCount,
} from "../../state/appStore";
import { rateHistoryBySession, type SessionTokenRate } from "../../state/tokenRateStore";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { useSharedClock } from "../../utils/sharedClock";
import { RunningTokenRate } from "./RunningTokenRate";

/** Upstream `globals.css` `.status-bar-shimmer`: 1.5s 24fps cadenced breathing (`1 → 0.45 → 1`). */
export const STATUS_BAR_SHIMMER_MS = 1500;
/** Upstream `CCAgentSessionView.tsx` `RunningStatusBar`: 1s linger at full opacity before fade-out. */
export const STATUS_BAR_LINGER_MS = 1000;
/** Upstream `STATUS_BAR_FADE_MS`: 400ms `ease-out` opacity fade before unmount. */
export const STATUS_BAR_FADE_MS = 400;

interface StatusSnapshot {
  label: string;
  elapsedText: string;
  tokenCount: number;
  entry: SessionTokenRate | undefined;
  startedAt: number | undefined;
  now: number;
}

export function RunningStatusBar(props: { sessionId: () => string }) {
  const accent = () => themeColor("status-bar-accent", activeTheme().tokens.warning);
  const isRunning = () => Boolean(activeStreamingSessionIds()[props.sessionId()]);
  const startedAt = () => streamingStartedAtBySession()[props.sessionId()];
  const rateEntry = () => rateHistoryBySession()[props.sessionId()];
  const now = useSharedClock(1000, () => {
    void props.sessionId();
    void startedAt();
    return isRunning();
  });

  let lastSnapshot: StatusSnapshot | null = null;
  let trackedShowSid = untracked(() => props.sessionId());
  let showInit = false;
  const showContent: Signal<boolean> = linkedSignal<boolean>(() => {
    const sid = props.sessionId();
    const running = isRunning();
    const switched = sid !== trackedShowSid;
    trackedShowSid = sid;
    if (!showInit) {
      showInit = true;
      return running;
    }
    if (switched) {
      lastSnapshot = null;
      return running;
    }
    if (running) return true;
    return untracked(showContent) && lastSnapshot !== null;
  });
  const fading = linkedSignal<boolean>(() => {
    void props.sessionId();
    void isRunning();
    return false;
  });

  const liveLabel = () => {
    const phase = streamingPhaseBySession()[props.sessionId()];
    if (phase?.kind === "tool" && phase.tool) return toolStatus(phase.tool, phase.summary);
    if (phase?.kind === "thinking") return tr("solo.status.thinking");
    if (phase?.kind === "generating") return tr("solo.status.generating");
    const name = (credentials()?.displayName || credentials()?.username || "").trim();
    return name ? trVars("solo.status.turnStart", { name }) : tr("solo.status.working");
  };

  const liveElapsed = () => {
    const seconds = Math.max(0, Math.floor((now() - (startedAt() ?? now())) / 1000));
    return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  };

  // Only the open conversation's output is counted live; the others report theirs with the speed.
  const liveOutputTokens = () => {
    if (activeSessionId() === props.sessionId()) return streamingTokenCount();
    const entry = rateEntry();
    if (!entry?.speed || entry.history.startedAt !== startedAt()) return 0;
    return entry.speed.totalOutputTokens ?? entry.speed.tokens;
  };

  // Capture the latest live snapshot while running so turn-end linger/fade keeps final text & metrics steady.
  effect(() => {
    if (!isRunning()) return;
    lastSnapshot = {
      label: liveLabel(),
      elapsedText: liveElapsed(),
      tokenCount: liveOutputTokens(),
      entry: rateEntry(),
      startedAt: startedAt(),
      now: now(),
    };
  });

  // Turn-end 1s linger + 400ms fade-out timers (showContent & fading resets are derived via linkedSignal above).
  let trackedSessionId = untracked(() => props.sessionId());
  let lingerTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  const clearFadeTimers = () => {
    if (lingerTimer !== null) {
      clearTimeout(lingerTimer);
      lingerTimer = null;
    }
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  effect(() => {
    const sid = props.sessionId();
    const running = isRunning();
    const switched = sid !== trackedSessionId;
    trackedSessionId = sid;

    clearFadeTimers();

    if (switched || running || !untracked(showContent) || lastSnapshot === null) {
      return;
    }

    const fadeMs = untracked(reduceMotion) ? 0 : STATUS_BAR_FADE_MS;
    lingerTimer = setTimeout(() => {
      lingerTimer = null;
      fading.set(true);
    }, STATUS_BAR_LINGER_MS);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      lastSnapshot = null;
      batch(() => {
        showContent.set(false);
        fading.set(false);
      });
    }, STATUS_BAR_LINGER_MS + fadeMs);

    return clearFadeTimers;
  });

  // Cadenced breathing (upstream DESIGN.md §14.4 / `status-shimmer`):
  // runs a 1.5s 24fps infinite native opacity breath (1 → 0.45 → 1) while activity arrives, and
  // settles cleanly at opacity 1 at the end of the active cycle during silent pauses.
  // Using `iterations: "infinite"` keeps zero inter-cycle gaps on the UI thread AND avoids blocking
  // NSH's finite-motion quiet waiter during long streaming turns.
  const shimmer = createMotion();
  let shimmerSessionId = untracked(() => props.sessionId());
  let shimmerPlaying = false;
  let shimmerStartedAt = 0;
  let shimmerIdleTimer: ReturnType<typeof setTimeout> | null = null;
  let alive = true;

  const clearShimmerIdleTimer = () => {
    if (shimmerIdleTimer !== null) {
      clearTimeout(shimmerIdleTimer);
      shimmerIdleTimer = null;
    }
  };

  const resetShimmer = () => {
    clearShimmerIdleTimer();
    shimmerPlaying = false;
    shimmerStartedAt = 0;
    shimmer.reset();
  };

  const scheduleShimmerIdleStop = () => {
    clearShimmerIdleTimer();
    const elapsed = shimmerStartedAt > 0 ? Date.now() - shimmerStartedAt : 0;
    const rem = STATUS_BAR_SHIMMER_MS - (elapsed % STATUS_BAR_SHIMMER_MS);
    const delay = rem < 50 ? STATUS_BAR_SHIMMER_MS : rem;
    shimmerIdleTimer = setTimeout(() => {
      shimmerIdleTimer = null;
      if (!alive) return;
      shimmerPlaying = false;
      shimmerStartedAt = 0;
      shimmer.reset();
    }, delay);
  };

  const triggerShimmerActivity = () => {
    if (!alive || !untracked(isRunning) || untracked(reduceMotion)) {
      resetShimmer();
      return;
    }
    if (!shimmerPlaying) {
      shimmerPlaying = true;
      shimmerStartedAt = Date.now();
      void shimmer.play({
        duration: STATUS_BAR_SHIMMER_MS,
        easing: "easeInOut",
        frameRate: 24,
        iterations: "infinite",
        keyframes: { opacity: [1, 0.45, 1] },
      });
    }
    scheduleShimmerIdleStop();
  };

  effect(() => {
    const sid = props.sessionId();
    const running = isRunning();
    const reduced = reduceMotion();
    const switched = sid !== shimmerSessionId;
    shimmerSessionId = sid;

    // Activity signals that drive cadenced breathing while a turn runs.
    void startedAt();
    void liveLabel();
    void liveOutputTokens();
    const entry = rateEntry();
    void entry?.history.latestSampleAt;
    void entry?.speed?.elapsedMs;
    void entry?.speed?.tokens;

    if (!running || reduced) {
      resetShimmer();
      return;
    }
    if (switched) {
      resetShimmer();
    }
    triggerShimmerActivity();
  });

  cleanup(() => {
    alive = false;
    clearFadeTimers();
    clearShimmerIdleTimer();
    shimmerPlaying = false;
    shimmer.stop();
  });

  const displayLabel = () => (isRunning() ? liveLabel() : (lastSnapshot?.label ?? liveLabel()));
  const displayElapsed = () => (isRunning() ? liveElapsed() : (lastSnapshot?.elapsedText ?? liveElapsed()));
  const displayTokens = () => (isRunning() ? liveOutputTokens() : (lastSnapshot?.tokenCount ?? 0));
  const displayEntry = () => (isRunning() ? rateEntry() : lastSnapshot?.entry);
  const displayStartedAt = () => (isRunning() ? startedAt() : lastSnapshot?.startedAt);
  const displayNow = () => (isRunning() ? now() : (lastSnapshot?.now ?? now()));

  return (
    <If when={showContent()}>
      <View
        testID="solo-running-token-pill"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE["2"],
          paddingHorizontal: SPACE["2"],
          paddingVertical: 6,
          marginBottom: -SPACE["2.5"],
          opacity: fading() ? 0 : 1,
          transitionProperty: reduceMotion() ? undefined : "opacity",
          transitionDuration: reduceMotion() ? 0 : STATUS_BAR_FADE_MS,
          transitionTimingFunction: "ease-out",
        }}
      >
        <View
          testID="solo-running-status-indicator"
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            ...shimmer.style,
          }}
        >
          <View style={{ flexShrink: 0, transform: [{ translateY: -1 }] }}>
            <Icon name="sparkles" size={14} strokeWidth={1.9} color={accent()} />
          </View>
          <Text
            testID="solo-running-status-text"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              color: accent(),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {displayLabel()}
          </Text>
        </View>
        <RunningTokenRate
          elapsedText={displayElapsed()}
          tokenCount={displayTokens()}
          entry={displayEntry()}
          startedAt={displayStartedAt()}
          now={displayNow()}
        />
      </View>
    </If>
  );
}
